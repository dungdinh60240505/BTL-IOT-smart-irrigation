'use client'

import type { CSSProperties } from 'react'
import { SCENE_COLORS } from '../dashboard/greenhouse-3d-types'
import { STATUS_COLOR, type TwinSection } from './digital-twin-utils'

export type TwinMode = 'analytic' | 'pipes'
export type TwinFocus = 'overview' | 'pipes' | 'tank'
export const TANK_ID = '__tank'

const W = 1000
const H = 640
const L = 200
const R = 980
const BASE = 470
const PIPE_Y = 568
const OH_Y = 300
const TANK = { x: 36, y: 250, w: 110, h: 220 }
const FOCUS: Record<TwinFocus, { s: number; cx: number; cy: number }> = {
  overview: { s: 1, cx: 500, cy: 320 },
  tank: { s: 1.9, cx: 110, cy: 400 },
  pipes: { s: 1.6, cx: 520, cy: 500 },
}

const CSS = `
@keyframes dtflow{to{stroke-dashoffset:-32}}
@keyframes dtspin{to{transform:rotate(360deg)}}
@keyframes dtdrop{0%{transform:translateY(0);opacity:1}100%{transform:translateY(95px);opacity:0}}
@keyframes dtsway{0%,100%{transform:rotate(-2.5deg)}50%{transform:rotate(2.5deg)}}
@keyframes dtpulse{0%,100%{opacity:.15}50%{opacity:.55}}
@keyframes dtblink{0%,100%{opacity:1}50%{opacity:.5}}
@keyframes dtx{from{transform:translateX(0)}to{transform:translateX(var(--dx))}}
@keyframes dty{0%{transform:translateY(0);opacity:0}12%{opacity:1}100%{transform:translateY(84px);opacity:.15}}
@keyframes dtmist{0%,100%{opacity:.65}50%{opacity:1}}
@keyframes dtsplash{0%{transform:scale(.25);opacity:.95}100%{transform:scale(1);opacity:0}}
@keyframes dtshake{0%,100%{transform:translateY(0)}50%{transform:translateY(-.9px)}}
.dt-splash{transform-box:fill-box;transform-origin:center;animation:dtsplash .85s ease-out infinite}
.dt-hot{cursor:pointer}
.dt-hot:hover .dt-pill{filter:brightness(.97) drop-shadow(0 3px 6px rgba(15,23,42,.25))}
.dt-spin{transform-box:fill-box;transform-origin:center;animation:dtspin .55s linear infinite}
`

function leafColor(s: TwinSection) {
  if (s.status === 'offline') return '#8a9a8f'
  if (s.soilHealth === 'dry') return SCENE_COLORS.leafDry
  if (s.soilHealth === 'wet') return SCENE_COLORS.leafWet
  if (s.soilHealth === 'healthy') return SCENE_COLORS.leafHealthy
  return SCENE_COLORS.leafUnknown
}

function archY(x: number) {
  const dx = (x - (L + R) / 2) / ((R - L) / 2)
  return 250 - 190 * Math.sqrt(Math.max(0, 1 - dx * dx))
}

const LEAF = 'M0 0 C-10 -7 -11 -25 0 -36 C11 -25 10 -7 0 0Z'
const LEAF_LEFT = 'M0 0 C-10 -7 -11 -25 0 -36Z'
// góc, tỉ lệ, lớp (0 = lá ngoài phía sau, 1 = lá trong phía trước)
const LEAVES: [number, number, number][] = [
  [-58, 0.8, 0], [58, 0.8, 0], [-40, 0.92, 0], [40, 0.92, 0],
  [-22, 1, 1], [22, 1, 1], [-8, 1.1, 1], [8, 1.1, 1], [0, 1.18, 1],
]

function Plant({ color, droop, delay, flower }: { color: string; droop: boolean; delay: number; flower: boolean }) {
  return (
    <g>
      <ellipse cx={0} cy={1} rx={14} ry={4} fill="#1c1209" opacity={0.4} />
      <g style={{ animation: `dtsway ${2.6 + (delay % 3) * 0.4}s ease-in-out ${delay * 0.3}s infinite` }}>
        {LEAVES.map(([a, sc, layer], j) => (
          <g key={j} transform={`rotate(${droop ? a * 1.3 : a}) scale(${sc}, ${droop ? sc * 0.72 : sc})`}>
            <path d={LEAF} fill={color} stroke="#000" strokeOpacity={0.2} strokeWidth={0.8} />
            {layer === 0 && <path d={LEAF} fill="#000" opacity={0.16} />}
            <path d={LEAF_LEFT} fill="#fff" opacity={0.16} />
            <path d="M0 -2 L0 -30" stroke="#fff" strokeOpacity={0.4} strokeWidth={0.9} />
          </g>
        ))}
        {flower && !droop && <circle cx={0} cy={-14} r={3.2} fill="#fde68a" stroke="#f59e0b" strokeWidth={0.8} />}
      </g>
    </g>
  )
}

const SOIL_Y = 402

function Sprinkler({ x, running, delay }: { x: number; running: boolean; delay: number }) {
  const y0 = OH_Y + 16
  return (
    <g>
      <circle cx={x} cy={OH_Y} r={5.5} fill="#cbd5e1" stroke="#475569" strokeWidth={1} />
      <rect x={x - 3} y={OH_Y + 3} width={6} height={9} rx={1.5} fill="#64748b" stroke="#334155" strokeWidth={0.8} />
      <path d={`M${x - 6} ${OH_Y + 12} h12 l-3 5 h-6z`} fill="#94a3b8" stroke="#334155" strokeWidth={0.8} />
      {running && (
        <>
          <path
            d={`M${x} ${y0} L${x - 48} ${SOIL_Y} Q${x} ${SOIL_Y + 10} ${x + 48} ${SOIL_Y} Z`}
            fill="url(#dt-mist)"
            style={{ animation: 'dtmist 1.1s ease-in-out infinite' }}
          />
          {[-1, -0.82, -0.64, -0.46, -0.28, -0.1, 0.1, 0.28, 0.46, 0.64, 0.82, 1].map((f, d) => {
            const wait = `${((d * 0.07 + delay) % 0.8).toFixed(2)}s`
            return (
              <g key={d} style={{ '--dx': `${f * 46}px`, animation: `dtx .8s linear ${wait} infinite` } as CSSProperties}>
                <circle
                  cx={x}
                  cy={y0}
                  r={3 + (d % 3) * 0.6}
                  fill="#38bdf8"
                  stroke="#e0f2fe"
                  strokeWidth={1}
                  style={{ animation: `dty .8s cubic-bezier(.25,.1,.7,.5) ${wait} infinite` }}
                />
              </g>
            )
          })}
          <ellipse className="dt-splash" cx={x} cy={SOIL_Y + 3} rx={36} ry={6} fill="none" stroke="#bae6fd" strokeWidth={1.6} />
          <ellipse className="dt-splash" cx={x} cy={SOIL_Y + 3} rx={36} ry={6} fill="none" stroke="#e0f2fe" strokeWidth={1} style={{ animationDelay: '.42s' }} />
        </>
      )}
    </g>
  )
}

function Pump({ x, running, online, scale = 1 }: { x: number; running: boolean; online: boolean; scale?: number }) {
  return (
    <g transform={`translate(${x},${PIPE_Y}) scale(${scale})`}>
      <ellipse cx={-14} cy={27} rx={46} ry={5} fill="#0f172a" opacity={0.18} />
      <rect x={-56} y={17} width={84} height={9} rx={3} fill="#334155" />
      <g style={running ? { animation: 'dtshake .12s linear infinite' } : undefined}>
        {/* động cơ có cánh tản nhiệt */}
        <rect x={-54} y={-16} width={34} height={34} rx={7} fill={running ? 'url(#dt-pump-on)' : 'url(#dt-pump-off)'} stroke="#e2e8f0" strokeWidth={1.5} />
        {[-48, -43, -38, -33, -28].map((fx) => (
          <line key={fx} x1={fx} y1={-10} x2={fx} y2={12} stroke="#fff" strokeOpacity={0.28} strokeWidth={1.6} />
        ))}
        <rect x={-22} y={-6} width={10} height={14} fill="#94a3b8" stroke="#475569" strokeWidth={0.8} />
        {/* vỏ bơm */}
        {running && <circle cx={0} cy={2} r={25} fill="none" stroke="#38bdf8" strokeWidth={2} style={{ animation: 'dtpulse 1s infinite' }} />}
        <circle cx={0} cy={2} r={20} fill="url(#dt-housing)" stroke="#e2e8f0" strokeWidth={2} />
        <circle cx={0} cy={2} r={14} fill="#0b2a44" stroke="#94a3b8" strokeWidth={1} />
        <g transform="translate(0,2)">
          <g className={running ? 'dt-spin' : ''}>
            {[0, 60, 120, 180, 240, 300].map((a) => (
              <path key={a} d="M0 0 C3 -3 8 -4 12 -2 C8 1 3 1 0 0Z" fill="#e2e8f0" transform={`rotate(${a})`} />
            ))}
          </g>
        </g>
        <circle cx={0} cy={2} r={3.2} fill="#f8fafc" stroke="#64748b" strokeWidth={1} />
        {[[-14, -12], [14, -12], [-14, 16], [14, 16]].map(([bx, by], k) => (
          <circle key={k} cx={bx} cy={by} r={1.8} fill="#64748b" />
        ))}
        {/* cổng ra */}
        <rect x={-6} y={-30} width={12} height={10} fill="#94a3b8" stroke="#475569" strokeWidth={0.8} />
        <rect x={-9} y={-32} width={18} height={4} rx={1.5} fill="#cbd5e1" stroke="#475569" strokeWidth={0.8} />
        {/* đồng hồ áp suất */}
        <circle cx={-37} cy={-24} r={8} fill="#f8fafc" stroke="#475569" strokeWidth={1.5} />
        <g style={{ transform: `translate(-37px,-24px) rotate(${running ? 55 : -55}deg)`, transition: 'transform .6s' }}>
          <line x1={0} y1={0} x2={0} y2={-6} stroke="#ef4444" strokeWidth={1.6} strokeLinecap="round" />
        </g>
        {/* đèn trạng thái */}
        <circle cx={-47} cy={10} r={3.6} fill={running ? '#22c55e' : online ? '#94a3b8' : '#ef4444'} stroke="#fff" strokeWidth={1} />
      </g>
    </g>
  )
}

function Valve({ x, y }: { x: number; y: number }) {
  return (
    <g transform={`translate(${x},${y})`}>
      <rect x={-8} y={-6} width={16} height={12} rx={3} fill="#2f6f5e" stroke="#fff" strokeWidth={1.2} />
      <rect x={-1.5} y={-15} width={3} height={10} fill="#9ca3af" />
      <rect x={-7} y={-18} width={14} height={4} rx={2} fill="#dc2626" />
    </g>
  )
}

export default function TwinView({
  sections,
  selectedId,
  mode,
  focus,
  level,
  onSelect,
  aiHint = false,
}: {
  sections: TwinSection[]
  selectedId: string | null
  mode: TwinMode
  focus: TwinFocus
  level: number | null
  onSelect: (id: string | null) => void
  aiHint?: boolean
}) {
  const n = sections.length
  const gap = 28
  const inner = R - L - 30
  const bedW = Math.max(60, Math.min(n === 1 ? 460 : 150, (inner - (n + 1) * gap) / Math.max(1, n)))
  const startX = L + 15 + (inner - (n * bedW + (n + 1) * gap)) / 2 + gap
  const bedX = (i: number) => startX + i * (bedW + gap)
  const riserX = (i: number) => bedX(i) - gap / 2
  const tcx = TANK.x + TANK.w / 2
  const lastRiser = n ? riserX(n - 1) : tcx
  const pipes = mode === 'pipes'
  const pipeColor = pipes ? '#0ea5e9' : '#94a3a8'
  const pipeW = pipes ? 12 : 10
  const dim = pipes ? 0.3 : 1
  const low = sections.some((s) => s.waterLow)
  const tankColor = low ? '#ef4444' : level === null ? '#94a3b8' : '#38bdf8'
  const f = FOCUS[focus]
  const ribs = [0, 1, 2, 3, 4, 5, 6].map((k) => L + (k * (R - L)) / 6)

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="h-full w-full select-none"
      onClick={() => onSelect(null)}
      role="img"
      aria-label="Mô hình số nhà kính"
    >
      <style>{CSS}</style>
      <defs>
        <linearGradient id="dt-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#e3f1e8" />
          <stop offset="1" stopColor="#f5f9f6" />
        </linearGradient>
        <linearGradient id="dt-glass" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#bfe9f5" stopOpacity=".55" />
          <stop offset="1" stopColor="#e8f7ef" stopOpacity=".25" />
        </linearGradient>
        <linearGradient id="dt-floor" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#d7e3da" />
          <stop offset="1" stopColor="#c3d2c7" />
        </linearGradient>
        <linearGradient id="dt-mist" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#e0f2fe" stopOpacity=".12" />
          <stop offset="1" stopColor="#38bdf8" stopOpacity=".62" />
        </linearGradient>
        <linearGradient id="dt-pump-on" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#60a5fa" />
          <stop offset="1" stopColor="#1d4ed8" />
        </linearGradient>
        <linearGradient id="dt-pump-off" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#94a3b8" />
          <stop offset="1" stopColor="#475569" />
        </linearGradient>
        <linearGradient id="dt-housing" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#f8fafc" />
          <stop offset="1" stopColor="#8fa1b5" />
        </linearGradient>
        <pattern id="dt-hatch" width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="5" height="10" fill="#ffffff" fillOpacity=".55" />
        </pattern>
      </defs>
      <rect width={W} height={H} fill="url(#dt-sky)" />

      <g style={{ transform: `translate(${500 - f.cx * f.s}px,${320 - f.cy * f.s}px) scale(${f.s})`, transformOrigin: '0 0', transition: 'transform .7s ease' }}>
        <rect x={0} y={BASE} width={W} height={H - BASE} fill="url(#dt-floor)" />

        {/* Khung nhà kính */}
        <g opacity={pipes ? 0.45 : 1}>
          <path d={`M${L} ${BASE} V250 A${(R - L) / 2} 190 0 0 1 ${R} 250 V${BASE} Z`} fill="url(#dt-glass)" />
          {ribs.map((x) => (
            <line key={x} x1={x} y1={BASE} x2={x} y2={archY(x)} stroke="#94a3b8" strokeWidth={x === L || x === R ? 5 : 2} opacity={0.6} />
          ))}
          <path d={`M${L} ${BASE} V250 A${(R - L) / 2} 190 0 0 1 ${R} 250 V${BASE}`} fill="none" stroke="#94a3b8" strokeWidth={6} />
          <path d={`M${L + 16} ${BASE} V252 A${(R - L) / 2 - 16} 174 0 0 1 ${R - 16} 252 V${BASE}`} fill="none" stroke="#b6c2cc" strokeWidth={2.5} />
          <line x1={L} y1={BASE} x2={R} y2={BASE} stroke="#7b8794" strokeWidth={5} />
        </g>

        {/* Bồn nước */}
        <g className="dt-hot" onClick={(e) => { e.stopPropagation(); onSelect(TANK_ID) }}>
          <rect x={TANK.x} y={TANK.y} width={TANK.w} height={TANK.h} rx={16} fill="#f1f5f9" stroke={selectedId === TANK_ID ? '#0f766e' : '#94a3b8'} strokeWidth={selectedId === TANK_ID ? 4 : 3} />
          <rect
            x={TANK.x + 6}
            y={TANK.y + 6}
            width={TANK.w - 12}
            height={TANK.h - 12}
            rx={11}
            fill={tankColor}
            fillOpacity={0.8}
            style={{ transform: `scaleY(${Math.max(0.02, (level ?? 0) / 100)})`, transformBox: 'fill-box', transformOrigin: '50% 100%', transition: 'transform .9s ease' }}
          />
          <rect x={TANK.x} y={TANK.y} width={TANK.w} height={TANK.h} rx={16} fill="url(#dt-glass)" opacity={0.6} />
          {low && <rect x={TANK.x} y={TANK.y} width={TANK.w} height={TANK.h} rx={16} fill="#ef4444" style={{ animation: 'dtpulse 1.2s infinite' }} />}
          <text x={tcx} y={TANK.y + TANK.h / 2 + 6} textAnchor="middle" fontSize={22} fontWeight={700} fill="#0f172a">
            {level === null ? '--' : `${Math.round(level)}%`}
          </text>
          <g transform={`translate(${tcx},${TANK.y - 20})`}>
            <rect x={-46} y={-14} width={92} height={26} rx={13} fill="#fff" stroke={low ? '#ef4444' : '#cbd5e1'} />
            <text textAnchor="middle" y={4} fontSize={12} fontWeight={600} fill={low ? '#b91c1c' : '#334155'}>
              Bồn nước{low ? ' ⚠' : ''}
            </text>
          </g>
        </g>

        {/* Đường ống chính + nhánh */}
        <g fill="none" strokeLinecap="round" strokeLinejoin="round">
          <path d={`M${tcx} ${TANK.y + TANK.h} V${PIPE_Y} H${lastRiser}`} stroke={pipeColor} strokeWidth={pipeW} />
          {sections.map((s, i) => (
            <path key={s.id} d={`M${riserX(i)} ${PIPE_Y} V${OH_Y} H${bedX(i) + bedW + 8}`} stroke={pipeColor} strokeWidth={pipeW - 3} />
          ))}
          {sections.map((s, i) =>
            s.pumpOn && s.online ? (
              <path
                key={s.id}
                d={`M${tcx} ${TANK.y + TANK.h} V${PIPE_Y} H${riserX(i)} V${OH_Y} H${bedX(i) + bedW + 8}`}
                stroke="#e0f2fe"
                strokeWidth={4}
                strokeDasharray="3 13"
                style={{ animation: 'dtflow .8s linear infinite' }}
              />
            ) : null,
          )}
        </g>

        {/* Các luống */}
        {sections.map((s, i) => {
          const x = bedX(i)
          const color = STATUS_COLOR[s.status]
          const sel = s.id === selectedId
          const sc = (0.7 + 0.3 * ((s.health ?? 60) / 100)) * (0.6 + 0.4 * (Math.min(bedW, 150) / 150))
          const soil = s.soilHealth === 'dry' ? SCENE_COLORS.soilDry : s.soilHealth === 'wet' ? SCENE_COLORS.soilWet : SCENE_COLORS.soilHealthy
          const top = `${x + 18},380 ${x + bedW + 18},380 ${x + bedW},430 ${x},430`
          const label = bedW >= 110 ? (s.name.length > 13 ? s.name.slice(0, 12) + '…' : s.name) : `#${i + 1}`
          const extra = pipes ? (s.pumpOn ? 'Bơm ON' : 'Bơm OFF') : s.health !== null ? `${s.health}%` : '--'
          const pw = label.length * 7.4 + extra.length * 7.4 + 46
          const cx = x + bedW / 2 + 9
          const running = s.pumpOn && s.online
          const plantCount = Math.max(4, Math.round(bedW / 56))
          return (
            <g key={s.id} className="dt-hot" onClick={(e) => { e.stopPropagation(); onSelect(s.id) }}>
              <title>{`${s.name} — ${s.deviceName}`}</title>
              <ellipse cx={x + bedW / 2 + 9} cy={BASE + 22} rx={bedW * 0.62} ry={11} fill={color} style={{ animation: s.status === 'critical' ? 'dtpulse 1s infinite' : undefined }} opacity={s.status === 'ok' ? 0.12 : s.status === 'offline' ? 0.2 : 0.35} />
              <rect x={x} y={430} width={bedW} height={40} fill="#a1805a" />
              <rect x={x} y={430} width={bedW} height={5} fill="#b89570" />
              <polygon points={top} fill={soil} opacity={dim} />
              {running && <polygon points={top} fill="#0b1a2e" opacity={0.28} />}
              {sel && <polygon points={top} fill="url(#dt-hatch)" stroke="#0f766e" strokeWidth={3} />}
              <text x={x + bedW / 2} y={458} textAnchor="middle" fontSize={13} fontWeight={700} fill="#fff">
                {s.telemetry?.soil_humidity != null ? `💧 ${Math.round(s.telemetry.soil_humidity)}%` : '💧 --'}
              </text>

              <g opacity={dim}>
                {Array.from({ length: plantCount }, (_, k) => (
                  <g key={k} transform={`translate(${x + 22 + ((k + 0.5) * (bedW - 30)) / plantCount},${410 + (k % 2) * 6}) scale(${sc * 1.45})`}>
                    <Plant color={leafColor(s)} droop={s.soilHealth === 'dry'} delay={k + i} flower={s.soilHealth === 'healthy' && k % 5 === 2} />
                  </g>
                ))}
              </g>

              {/* Cảm biến */}
              <line x1={x + 8} y1={430} x2={x + 8} y2={378} stroke="#334155" strokeWidth={2} />
              <circle cx={x + 8} cy={375} r={5.5} fill={s.online ? SCENE_COLORS.nodeOnline : SCENE_COLORS.nodeOffline} stroke="#fff" strokeWidth={1.5} />

              {/* Vòi phun */}
              {(n === 1 ? [0.125, 0.375, 0.625, 0.875] : [0.25, 0.75]).map((p, d) => (
                <Sprinkler key={p} x={x + bedW * p + 8} running={running} delay={d * 0.2} />
              ))}

              {/* Van, khớp nối và máy bơm */}
              <circle cx={riserX(i)} cy={OH_Y} r={6} fill={pipeColor} />
              <Valve x={riserX(i)} y={n === 1 ? 488 : 510} />
              <Pump x={riserX(i)} running={running} online={s.online} scale={n === 1 ? 1.5 : 1} />

              {/* Hotspot dạng pill như ảnh mẫu */}
              <line x1={cx} y1={350} x2={cx} y2={372} stroke="#fff" strokeWidth={2} opacity={0.9} />
              <circle cx={cx} cy={374} r={4} fill="#fff" stroke={color} strokeWidth={2} />
              <g className="dt-pill" transform={`translate(${cx - pw / 2},322)`}>
                <rect width={pw} height={28} rx={14} fill={sel ? '#1f2937' : '#fff'} stroke={color} strokeWidth={2} />
                <circle cx={14} cy={14} r={5} fill={color} style={{ animation: s.status === 'critical' ? 'dtpulse 1s infinite' : undefined }} />
                <text x={26} y={18} fontSize={12} fontWeight={600} fill={sel ? '#fff' : '#1e293b'}>
                  {label}
                </text>
                <text x={pw - 10} y={18} fontSize={12} fontWeight={700} textAnchor="end" fill={sel ? '#fff' : color}>
                  {extra}
                  {s.status === 'critical' ? ' ⚠' : ''}
                </text>
              </g>
              {aiHint && (
                <g transform={`translate(${cx + pw / 2 + 8},322)`} style={{ animation: 'dtblink 1.3s ease-in-out infinite' }}>
                  <rect width={88} height={28} rx={14} fill="#fef3c7" stroke="#f59e0b" strokeWidth={1.5} />
                  <text x={44} y={18} fontSize={12} fontWeight={700} textAnchor="middle" fill="#b45309">✨ AI gợi ý</text>
                </g>
              )}
            </g>
          )
        })}

        {n === 0 && (
          <text x={590} y={400} textAnchor="middle" fontSize={16} fill="#64748b">
            Chưa có thiết bị nào để hiển thị
          </text>
        )}
      </g>
    </svg>
  )
}
