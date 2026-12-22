import { useEffect, useMemo, useRef, useState } from 'react'
import Stadium3DViewer from './Stadium3DViewer'
import VideoTelestrator from './VideoTelestrator'
import type {
  CommentaryBeat,
  Point2D,
  StudioArrow,
  StudioKeyframe,
  StudioPlayer,
  StudioProject,
  TacticalEvent,
  TrackingFrame,
  TrackingPayload,
} from './types'

type WizardStep = 1 | 2 | 3 | 4
type PitchZone = 'penalty_left' | 'penalty_right' | 'midfield'
type BoardMode = 'move' | 'addA' | 'addB' | 'addGK'

const KIT_OPTIONS = [
  { id: 'white', label: 'Beyaz', primary: '#f8fafc', secondary: '#111827' },
  { id: 'black', label: 'Siyah', primary: '#18181b', secondary: '#f8fafc' },
  { id: 'rize', label: 'Mavi-Yeşil', primary: '#1d4ed8', secondary: '#16a34a' },
  { id: 'blue', label: 'Mavi', primary: '#2563eb', secondary: '#ffffff' },
  { id: 'gs', label: 'Sarı-Kırmızı', primary: '#facc15', secondary: '#dc2626' },
  { id: 'fb', label: 'Sarı-Lacivert', primary: '#facc15', secondary: '#1e3a8a' },
  { id: 'ts', label: 'Bordo-Mavi', primary: '#7f1d1d', secondary: '#0ea5e9' },
  { id: 'red', label: 'Kırmızı', primary: '#dc2626', secondary: '#ffffff' },
]

const TAG_OPTIONS = ['KURULUM', 'ARA PAS', 'KOŞU', 'BİRE BİR', 'ŞUT', 'GOL!']

const PITCH_LEN = 105
const PITCH_WID = 68

function getZoneBounds(zone: PitchZone) {
  if (zone === 'penalty_left') {
    return { xMin: -2, xMax: 34, zMin: 10, zMax: 58 }
  }
  if (zone === 'penalty_right') {
    return { xMin: 71, xMax: 107, zMin: 10, zMax: 58 }
  }
  return { xMin: 0, xMax: 105, zMin: 0, zMax: 68 }
}

function createLeftBoxGoalTemplate(): StudioProject {
  const players: StudioPlayer[] = [
    { id: 1, name: 'Pasör', number: 10, team: 0 },
    { id: 2, name: 'Forvet', number: 9, team: 0 },
    { id: 3, name: 'Destek', number: 7, team: 0 },
    { id: 4, name: 'Stoper 1', number: 4, team: 1 },
    { id: 5, name: 'Stoper 2', number: 5, team: 1 },
    { id: 6, name: 'Bek', number: 2, team: 1 },
    { id: 7, name: 'Kaleci', number: 1, team: 2 },
  ]
  const keyframes: StudioKeyframe[] = [
    {
      id: 'kf-1',
      tag: 'KURULUM',
      subtitle: 'Ceza sahası yayında top tutuluyor; Forvet savunma arkasına koşu için hazırlanıyor.',
      durationSec: 2.6,
      isGoal: false,
      positions: {
        1: { x: 22.5, z: 34.5 },
        2: { x: 18.2, z: 42.5 },
        3: { x: 20.5, z: 22.5 },
        4: { x: 14.5, z: 39.2 },
        5: { x: 13.8, z: 27.5 },
        6: { x: 17.5, z: 21.5 },
        7: { x: 2.5, z: 33.8 },
      },
      ball: { x: 21.9, z: 34.5 },
      ballHeight: 0.35,
    },
    {
      id: 'kf-2',
      tag: 'ARA PAS',
      subtitle: 'Savunma arkasına ara pası! Forvet stoperlerin arasından ceza sahasına sızıyor.',
      durationSec: 2.6,
      isGoal: false,
      positions: {
        1: { x: 20.2, z: 34.2 },
        2: { x: 11.4, z: 39.0 },
        3: { x: 14.2, z: 24.5 },
        4: { x: 12.6, z: 35.8 },
        5: { x: 11.8, z: 28.0 },
        6: { x: 13.5, z: 23.0 },
        7: { x: 4.8, z: 35.5 },
      },
      ball: { x: 10.6, z: 38.6 },
      ballHeight: 0.4,
    },
    {
      id: 'kf-3',
      tag: 'GOL!',
      subtitle: 'Kaleci açılırken tek vuruşla uzak köşeye — top ağlarda, GOL!',
      durationSec: 2.8,
      isGoal: true,
      positions: {
        1: { x: 18.6, z: 34.0 },
        2: { x: 7.4, z: 36.8 },
        3: { x: 11.2, z: 26.5 },
        4: { x: 9.2, z: 34.8 },
        5: { x: 8.6, z: 29.8 },
        6: { x: 10.8, z: 24.8 },
        7: { x: 4.1, z: 36.4 },
      },
      ball: { x: -1.1, z: 32.8 },
      ballHeight: 0.9,
    },
  ]
  const arrows: StudioArrow[] = [
    {
      id: 'ar-1',
      keyframeIdx: 0,
      type: 'pass',
      fromId: 1,
      toId: 2,
      label: 'Ara Pas',
    },
    {
      id: 'ar-2',
      keyframeIdx: 1,
      type: 'run',
      fromId: 2,
      toId: null,
      label: 'Ceza Sahası Koşusu',
    },
    {
      id: 'ar-3',
      keyframeIdx: 1,
      type: 'zone',
      fromId: 2,
      label: 'Boşluk Alanı',
    },
    {
      id: 'ar-4',
      keyframeIdx: 2,
      type: 'shot',
      fromId: 2,
      toId: null,
      label: 'Gol Vuruşu',
    },
  ]
  return {
    title: 'Ceza Sahası Ara Pası ve Gol',
    pitchZone: 'penalty_left',
    teamAName: 'Takım A',
    teamBName: 'Takım B',
    teamAKitId: 'white',
    teamBKitId: 'blue',
    players,
    keyframes,
    arrows,
  }
}

function createEmptyProject(zone: PitchZone): StudioProject {
  const gx = zone === 'penalty_left' ? 2.5 : zone === 'penalty_right' ? 102.5 : 8
  const midX = zone === 'penalty_left' ? 16.5 : zone === 'penalty_right' ? 88.5 : 52.5
  return {
    title: 'Yeni Pozisyon Analizi',
    pitchZone: zone,
    teamAName: 'Takım A',
    teamBName: 'Takım B',
    teamAKitId: 'white',
    teamBKitId: 'blue',
    players: [
      { id: 1, name: 'Oyuncu 1', number: 10, team: 0 },
      { id: 2, name: 'Oyuncu 2', number: 9, team: 0 },
      { id: 3, name: 'Savunma', number: 4, team: 1 },
      { id: 4, name: 'Kaleci', number: 1, team: 2 },
    ],
    keyframes: [
      {
        id: 'kf-1',
        tag: 'KURULUM',
        subtitle: 'Oyuncuları sahaya yerleştirip ilk anı kaydedin.',
        durationSec: 2.5,
        isGoal: false,
        positions: {
          1: { x: midX + (zone === 'penalty_right' ? -6 : 6), z: 34 },
          2: { x: midX + (zone === 'penalty_right' ? -2 : 2), z: 42 },
          3: { x: midX + (zone === 'penalty_right' ? 3 : -3), z: 36 },
          4: { x: gx, z: 34 },
        },
        ball: { x: midX + (zone === 'penalty_right' ? -5.5 : 5.5), z: 34 },
        ballHeight: 0.35,
      },
    ],
    arrows: [],
  }
}

function easeInOut(t: number): number {
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2
}

function compileProjectToTracking(project: StudioProject): TrackingPayload {
  const fps = 20
  const frames: TrackingFrame[] = []
  const beats: CommentaryBeat[] = []
  const events: TacticalEvent[] = []
  const kfs = project.keyframes
  const goalX = project.pitchZone === 'penalty_right' ? 105.8 : -0.8
  const goalSide =
    project.pitchZone === 'penalty_left'
      ? 'left'
      : project.pitchZone === 'penalty_right'
        ? 'right'
        : null

  let cursor = 0
  let goalTime: number | null = null

  for (let i = 0; i < kfs.length; i++) {
    const kf = kfs[i]
    const nextKf = kfs[i + 1]
    const segDur = Math.max(1.0, kf.durationSec || 2.5)
    const startT = cursor
    const endT = cursor + segDur
    cursor = endT

    const focusIds = project.arrows
      .filter((a) => a.keyframeIdx === i)
      .flatMap((a) => [a.fromId, a.toId])
      .filter((x): x is number => typeof x === 'number')

    beats.push({
      start: Number(startT.toFixed(2)),
      end: Number(endT.toFixed(2)),
      tag: kf.tag,
      text: kf.subtitle || `${kf.tag} anı`,
      focus_player_id: focusIds[0] ?? null,
      focus_ids: Array.from(new Set(focusIds)),
    })

    if (kf.isGoal && goalTime === null) {
      // Gol efekti: ilgili kareye ulasildiginda patlar!
      goalTime = Number((startT + segDur * 0.45).toFixed(2))
    }

    // Ok / Bolge olaylarini gercek anahtar kare koordinatlarindan uret
    const kfArrows = project.arrows.filter((a) => a.keyframeIdx === i)
    for (const ar of kfArrows) {
      const fromPos =
        ar.fromId != null ? kf.positions[ar.fromId] || kf.ball : ar.fromPoint || kf.ball
      const toPos =
        ar.toId != null
          ? (nextKf?.positions[ar.toId] || kf.positions[ar.toId] || { x: goalX, z: 34 })
          : ar.toPoint || { x: project.pitchZone === 'penalty_right' ? 104.2 : 0.8, z: 34 }

      if (ar.type === 'zone') {
        events.push({
          id: ar.id,
          type: 'zone',
          start: Number(startT.toFixed(2)),
          end: Number(endT.toFixed(2)),
          x: fromPos.x,
          z: fromPos.z,
          rx: 5.2,
          rz: 3.8,
          label: ar.label || 'Boşluk Alanı',
        })
      } else if (ar.type === 'run') {
        const endRun =
          ar.toId != null
            ? (nextKf?.positions[ar.toId] || kf.positions[ar.toId] || toPos)
            : nextKf && ar.fromId != null && nextKf.positions[ar.fromId]
              ? nextKf.positions[ar.fromId]
              : toPos
        const mid = {
          x: (fromPos.x + endRun.x) * 0.5,
          z: (fromPos.z + endRun.z) * 0.5 + (fromPos.z > 34 ? -1.4 : 1.4),
        }
        events.push({
          id: ar.id,
          type: 'run',
          start: Number(startT.toFixed(2)),
          end: Number(endT.toFixed(2)),
          player_id: ar.fromId ?? null,
          points: [fromPos, mid, endRun],
          label: ar.label || 'Koşu Yolu',
        })
      } else {
        events.push({
          id: ar.id,
          type: ar.type,
          start: Number(startT.toFixed(2)),
          end: Number(endT.toFixed(2)),
          from_id: ar.fromId ?? null,
          to_id: ar.toId ?? null,
          from: fromPos,
          to: toPos,
          label: ar.label || (ar.type === 'shot' ? 'Şut' : 'Ara Pas'),
        })
      }
    }

    // Ara kare interpolasyonu (sifir titreme, yumusak 20 FPS -> Three.js'te 60 FPS!)
    const steps = Math.max(2, Math.round(segDur * fps))
    for (let s = 0; s < steps; s++) {
      const ratio = s / steps
      const e = nextKf ? easeInOut(ratio) : 0
      const t = startT + ratio * segDur

      const framePlayers = project.players.map((pl) => {
        const pA = kf.positions[pl.id] || { x: 20, z: 34 }
        const pB = nextKf?.positions[pl.id] || pA
        const x = pA.x + (pB.x - pA.x) * e
        const z = pA.z + (pB.z - pA.z) * e
        const vx = nextKf ? (pB.x - pA.x) / segDur : 0
        const vz = nextKf ? (pB.z - pA.z) / segDur : 0
        return {
          id: pl.id,
          team: pl.team,
          x: Number(x.toFixed(3)),
          z: Number(z.toFixed(3)),
          vx: Number(vx.toFixed(3)),
          vz: Number(vz.toFixed(3)),
        }
      })

      const bA = kf.ball
      const bB = nextKf?.ball || bA
      const bx = bA.x + (bB.x - bA.x) * e
      const bz = bA.z + (bB.z - bA.z) * e

      frames.push({
        t: Number(t.toFixed(3)),
        players: framePlayers,
        ball: { x: Number(bx.toFixed(3)), z: Number(bz.toFixed(3)) },
      })
    }
  }

  const kitA = KIT_OPTIONS.find((k) => k.id === project.teamAKitId) || KIT_OPTIONS[0]
  const kitB = KIT_OPTIONS.find((k) => k.id === project.teamBKitId) || KIT_OPTIONS[3]
  const playerMeta: Record<string, { name: string; number: number; team: number }> = {}
  for (const pl of project.players) {
    playerMeta[String(pl.id)] = { name: pl.name, number: pl.number, team: pl.team }
  }

  return {
    version: 4,
    pitch: { length_m: PITCH_LEN, width_m: PITCH_WID },
    pitch_zone: project.pitchZone,
    goal_side: goalSide,
    goal_time: goalTime,
    fps,
    duration_sec: Number(cursor.toFixed(2)),
    title: project.title || 'Pozisyon Analizi',
    teams: {
      '0': { name: project.teamAName, color: kitA.primary, kit_id: kitA.id },
      '1': { name: project.teamBName, color: kitB.primary, kit_id: kitB.id },
      '2': { name: 'Kaleci', color: '#f97316', kit_id: 'gk-orange' },
    },
    player_meta: playerMeta,
    events,
    commentary: {
      headline: project.title || 'Pozisyon Analizi',
      pitch_zone: project.pitchZone,
      attacking_team: 0,
      attacking_right: project.pitchZone === 'penalty_right',
      events,
      beats,
      key_players: project.players.map((p) => ({
        id: p.id,
        team: p.team,
        frames: frames.length,
        max_speed: 6,
      })),
    },
    frames,
  }
}

export default function ManualTacticalStudio() {
  const [step, setStep] = useState<WizardStep>(2)
  const [project, setProject] = useState<StudioProject>(() => createLeftBoxGoalTemplate())
  const [activeKfIdx, setActiveKfIdx] = useState(0)
  const [selectedPlayerId, setSelectedPlayerId] = useState<number | null>(2)
  const [boardMode, setBoardMode] = useState<BoardMode>('move')

  // Referans video (yerel, yukleme yok!)
  const [refVideoUrl, setRefVideoUrl] = useState<string | null>(null)
  const [refVideoName, setRefVideoName] = useState<string | null>(null)

  // Ok ekleme formu
  const [arrowType, setArrowType] = useState<StudioArrow['type']>('pass')
  const [arrowFromId, setArrowFromId] = useState<string>('1')
  const [arrowToId, setArrowToId] = useState<string>('2')
  const [arrowLabel, setArrowLabel] = useState<string>('')

  const boardCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const dragRef = useRef<{ kind: 'player' | 'ball'; id?: number } | null>(null)
  const jsonInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    return () => {
      if (refVideoUrl) URL.revokeObjectURL(refVideoUrl)
    }
  }, [refVideoUrl])

  const safeKfIdx = Math.min(activeKfIdx, Math.max(0, project.keyframes.length - 1))
  const currentKf = project.keyframes[safeKfIdx]
  const prevKf = safeKfIdx > 0 ? project.keyframes[safeKfIdx - 1] : null
  const bounds = useMemo(() => getZoneBounds(project.pitchZone), [project.pitchZone])

  const kitA = KIT_OPTIONS.find((k) => k.id === project.teamAKitId) || KIT_OPTIONS[0]
  const kitB = KIT_OPTIONS.find((k) => k.id === project.teamBKitId) || KIT_OPTIONS[3]

  const selectedPlayer = project.players.find((p) => p.id === selectedPlayerId) || null

  const compiledTracking = useMemo(() => compileProjectToTracking(project), [project])

  // 2D Etkilesimli Saha Tahtasi Cizimi
  useEffect(() => {
    if (step !== 2 && step !== 3) return
    const canvas = boardCanvasRef.current
    if (!canvas || !currentKf) return

    const drawBoard = () => {
      const rect = canvas.getBoundingClientRect()
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const w = Math.max(1, Math.round(rect.width * dpr))
      const h = Math.max(1, Math.round(rect.height * dpr))
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w
        canvas.height = h
      }
      const ctx = canvas.getContext('2d')
      if (!ctx) return

      const toX = (xm: number) => ((xm - bounds.xMin) / (bounds.xMax - bounds.xMin)) * w
      const toY = (zm: number) => ((zm - bounds.zMin) / (bounds.zMax - bounds.zMin)) * h

      // Cim seritleri
      ctx.fillStyle = '#1f642a'
      ctx.fillRect(0, 0, w, h)
      const stripeMeters = 5.5
      for (let xm = 0; xm < PITCH_LEN; xm += stripeMeters * 2) {
        ctx.fillStyle = '#257232'
        const x0 = toX(xm)
        const x1 = toX(xm + stripeMeters)
        ctx.fillRect(x0, 0, x1 - x0, h)
      }

      // Saha cizgileri
      ctx.strokeStyle = 'rgba(248, 250, 252, 0.9)'
      ctx.lineWidth = Math.max(2, dpr * 2)

      // Dis sinir
      ctx.strokeRect(toX(0), toY(0), toX(PITCH_LEN) - toX(0), toY(PITCH_WID) - toY(0))
      // Orta saha cizgisi + yuvarlak
      ctx.beginPath()
      ctx.moveTo(toX(PITCH_LEN / 2), toY(0))
      ctx.lineTo(toX(PITCH_LEN / 2), toY(PITCH_WID))
      ctx.stroke()
      ctx.beginPath()
      ctx.ellipse(
        toX(PITCH_LEN / 2),
        toY(PITCH_WID / 2),
        (9.15 / (bounds.xMax - bounds.xMin)) * w,
        (9.15 / (bounds.zMax - bounds.zMin)) * h,
        0,
        0,
        Math.PI * 2,
      )
      ctx.stroke()

      const drawEnd = (isRight: boolean) => {
        const px = isRight ? PITCH_LEN - 16.5 : 0
        const sx = isRight ? PITCH_LEN - 5.5 : 0
        ctx.strokeRect(toX(px), toY((PITCH_WID - 40.32) / 2), toX(px + 16.5) - toX(px), toY((PITCH_WID + 40.32) / 2) - toY((PITCH_WID - 40.32) / 2))
        ctx.strokeRect(toX(sx), toY((PITCH_WID - 18.32) / 2), toX(sx + 5.5) - toX(sx), toY((PITCH_WID + 18.32) / 2) - toY((PITCH_WID - 18.32) / 2))

        const spotX = isRight ? PITCH_LEN - 11 : 11
        ctx.fillStyle = '#f8fafc'
        ctx.beginPath()
        ctx.arc(toX(spotX), toY(PITCH_WID / 2), 3.5 * dpr, 0, Math.PI * 2)
        ctx.fill()

        ctx.beginPath()
        ctx.ellipse(
          toX(spotX),
          toY(PITCH_WID / 2),
          (9.15 / (bounds.xMax - bounds.xMin)) * w,
          (9.15 / (bounds.zMax - bounds.zMin)) * h,
          0,
          isRight ? Math.PI * 0.72 : -Math.PI * 0.28,
          isRight ? Math.PI * 1.28 : Math.PI * 0.28,
        )
        ctx.stroke()

        // Kale agi (acikca gorunur!)
        const gx0 = isRight ? PITCH_LEN : -2.2
        ctx.fillStyle = 'rgba(248, 250, 252, 0.22)'
        ctx.strokeStyle = '#ffffff'
        ctx.lineWidth = Math.max(2.5, dpr * 2.5)
        ctx.fillRect(
          toX(gx0),
          toY(PITCH_WID / 2 - 3.66),
          toX(gx0 + 2.2) - toX(gx0),
          toY(PITCH_WID / 2 + 3.66) - toY(PITCH_WID / 2 - 3.66),
        )
        ctx.strokeRect(
          toX(gx0),
          toY(PITCH_WID / 2 - 3.66),
          toX(gx0 + 2.2) - toX(gx0),
          toY(PITCH_WID / 2 + 3.66) - toY(PITCH_WID / 2 - 3.66),
        )
      }
      drawEnd(false)
      drawEnd(true)

      // Onceki kareden gelen hayalet iz (kullanici nereden nereye kaydirdigini net gorur!)
      if (prevKf) {
        ctx.save()
        ctx.setLineDash([4 * dpr, 4 * dpr])
        for (const pl of project.players) {
          const p0 = prevKf.positions[pl.id]
          const p1 = currentKf.positions[pl.id]
          if (!p0 || !p1) continue
          if (Math.hypot(p1.x - p0.x, p1.z - p0.z) < 0.4) continue
          ctx.strokeStyle = 'rgba(255,255,255,0.45)'
          ctx.lineWidth = 1.6 * dpr
          ctx.beginPath()
          ctx.moveTo(toX(p0.x), toY(p0.z))
          ctx.lineTo(toX(p1.x), toY(p1.z))
          ctx.stroke()
          ctx.fillStyle = 'rgba(255,255,255,0.3)'
          ctx.beginPath()
          ctx.arc(toX(p0.x), toY(p0.z), 5 * dpr, 0, Math.PI * 2)
          ctx.fill()
        }
        ctx.restore()
      }

      // Aktif karedeki oklar & tehlike bolgesi
      const kfArrows = project.arrows.filter((a) => a.keyframeIdx === safeKfIdx)
      for (const ar of kfArrows) {
        const fromPos = ar.fromId != null ? currentKf.positions[ar.fromId] || currentKf.ball : ar.fromPoint || currentKf.ball
        const goalPt = { x: project.pitchZone === 'penalty_right' ? 104.2 : 0.8, z: 34 }
        const toPos = ar.toId != null ? currentKf.positions[ar.toId] || goalPt : ar.toPoint || goalPt

        if (ar.type === 'zone') {
          ctx.save()
          ctx.fillStyle = 'rgba(250, 204, 21, 0.25)'
          ctx.strokeStyle = '#fde047'
          ctx.lineWidth = 2 * dpr
          ctx.beginPath()
          ctx.ellipse(
            toX(fromPos.x),
            toY(fromPos.z),
            (5.2 / (bounds.xMax - bounds.xMin)) * w,
            (3.8 / (bounds.zMax - bounds.zMin)) * h,
            0,
            0,
            Math.PI * 2,
          )
          ctx.fill()
          ctx.stroke()
          ctx.restore()
        } else {
          const x1 = toX(fromPos.x)
          const y1 = toY(fromPos.z)
          const x2 = toX(toPos.x)
          const y2 = toY(toPos.z)
          const ang = Math.atan2(y2 - y1, x2 - x1)
          const col = ar.type === 'shot' ? '#f97316' : ar.type === 'run' ? '#38bdf8' : '#facc15'
          ctx.save()
          ctx.strokeStyle = col
          ctx.fillStyle = col
          ctx.lineWidth = (ar.type === 'shot' ? 4 : 3.2) * dpr
          if (ar.type === 'run') ctx.setLineDash([6 * dpr, 4 * dpr])
          ctx.beginPath()
          ctx.moveTo(x1, y1)
          ctx.lineTo(x2, y2)
          ctx.stroke()
          ctx.setLineDash([])
          const hl = 11 * dpr
          ctx.beginPath()
          ctx.moveTo(x2, y2)
          ctx.lineTo(x2 - hl * Math.cos(ang - Math.PI / 6), y2 - hl * Math.sin(ang - Math.PI / 6))
          ctx.lineTo(x2 - hl * Math.cos(ang + Math.PI / 6), y2 - hl * Math.sin(ang + Math.PI / 6))
          ctx.closePath()
          ctx.fill()
          ctx.restore()
        }
      }

      // Oyuncular
      const pRadius = 15 * dpr
      for (const pl of project.players) {
        const pos = currentKf.positions[pl.id]
        if (!pos) continue
        const px = toX(pos.x)
        const py = toY(pos.z)
        const isSel = pl.id === selectedPlayerId
        const fill = pl.team === 2 ? '#f97316' : pl.team === 0 ? kitA.primary : kitB.primary
        const textCol =
          fill === '#f8fafc' || fill === '#facc15' ? '#0f172a' : '#f8fafc'

        if (isSel) {
          ctx.strokeStyle = '#facc15'
          ctx.lineWidth = 3.5 * dpr
          ctx.beginPath()
          ctx.arc(px, py, pRadius + 4 * dpr, 0, Math.PI * 2)
          ctx.stroke()
        }

        ctx.fillStyle = fill
        ctx.strokeStyle = '#0b1116'
        ctx.lineWidth = 2 * dpr
        ctx.beginPath()
        ctx.arc(px, py, pRadius, 0, Math.PI * 2)
        ctx.fill()
        ctx.stroke()

        ctx.fillStyle = textCol
        ctx.font = `bold ${11 * dpr}px -apple-system, BlinkMacSystemFont, sans-serif`
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText(String(pl.number), px, py + 0.5 * dpr)

        // Isim etiketi
        const lbl = pl.name.slice(0, 12)
        ctx.font = `600 ${10 * dpr}px -apple-system, BlinkMacSystemFont, sans-serif`
        const tw = ctx.measureText(lbl).width + 10 * dpr
        ctx.fillStyle = 'rgba(11, 17, 24, 0.85)'
        ctx.beginPath()
        ctx.roundRect(px - tw / 2, py + pRadius + 2 * dpr, tw, 15 * dpr, 6 * dpr)
        ctx.fill()
        ctx.fillStyle = '#f8fafc'
        ctx.fillText(lbl, px, py + pRadius + 10 * dpr)
      }

      // Top (parlak beyaz + siyah kenar)
      const bx = toX(currentKf.ball.x)
      const by = toY(currentKf.ball.z)
      ctx.fillStyle = '#fef08a'
      ctx.beginPath()
      ctx.arc(bx, by, 10 * dpr, 0, Math.PI * 2)
      ctx.globalAlpha = 0.35
      ctx.fill()
      ctx.globalAlpha = 1
      ctx.fillStyle = '#ffffff'
      ctx.strokeStyle = '#0f172a'
      ctx.lineWidth = 2 * dpr
      ctx.beginPath()
      ctx.arc(bx, by, 7.5 * dpr, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
    }

    drawBoard()
    const obs = new ResizeObserver(drawBoard)
    obs.observe(canvas)
    return () => obs.disconnect()
  }, [step, project, currentKf, prevKf, bounds, safeKfIdx, selectedPlayerId, kitA.primary, kitB.primary])

  const pointerToPitch = (e: React.PointerEvent<HTMLCanvasElement>): Point2D => {
    const rect = e.currentTarget.getBoundingClientRect()
    const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)))
    const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)))
    return {
      x: Number((bounds.xMin + nx * (bounds.xMax - bounds.xMin)).toFixed(2)),
      z: Number((bounds.zMin + ny * (bounds.zMax - bounds.zMin)).toFixed(2)),
    }
  }

  const handleBoardDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const pt = pointerToPitch(e)
    // Yeni oyuncu ekleme modundaysa hemen tiklanan yere koy!
    if (boardMode !== 'move') {
      const team: 0 | 1 | 2 = boardMode === 'addA' ? 0 : boardMode === 'addB' ? 1 : 2
      const nextId = project.players.reduce((m, p) => Math.max(m, p.id), 0) + 1
      const num = team === 2 ? 1 : project.players.filter((p) => p.team === team).length + 7
      const newPl: StudioPlayer = {
        id: nextId,
        name: team === 2 ? 'Kaleci' : team === 0 ? `Oyuncu ${num}` : `Savunma ${num}`,
        number: num,
        team,
      }
      setProject((prev) => ({
        ...prev,
        players: [...prev.players, newPl],
        keyframes: prev.keyframes.map((k) => ({
          ...k,
          positions: { ...k.positions, [nextId]: pt },
        })),
      }))
      setSelectedPlayerId(nextId)
      setBoardMode('move')
      return
    }

    // Once top kontrolu
    if (Math.hypot(pt.x - currentKf.ball.x, pt.z - currentKf.ball.z) <= 2.4) {
      dragRef.current = { kind: 'ball' }
      e.currentTarget.setPointerCapture(e.pointerId)
      return
    }

    // En yakin oyuncu
    let hitId: number | null = null
    let bestD = 3.2
    for (const pl of project.players) {
      const pos = currentKf.positions[pl.id]
      if (!pos) continue
      const d = Math.hypot(pt.x - pos.x, pt.z - pos.z)
      if (d < bestD) {
        bestD = d
        hitId = pl.id
      }
    }
    if (hitId !== null) {
      setSelectedPlayerId(hitId)
      dragRef.current = { kind: 'player', id: hitId }
      e.currentTarget.setPointerCapture(e.pointerId)
    }
  }

  const handleBoardMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current
    if (!drag) return
    const pt = pointerToPitch(e)
    setProject((prev) => ({
      ...prev,
      keyframes: prev.keyframes.map((kf, idx) => {
        if (idx !== safeKfIdx) return kf
        if (drag.kind === 'ball') return { ...kf, ball: pt }
        if (drag.id !== undefined) {
          return { ...kf, positions: { ...kf.positions, [drag.id]: pt } }
        }
        return kf
      }),
    }))
  }

  const handleBoardUp = () => {
    dragRef.current = null
  }

  const handleAddKeyframe = () => {
    const last = project.keyframes[project.keyframes.length - 1]
    const nextIdx = project.keyframes.length + 1
    const newKf: StudioKeyframe = {
      id: `kf-${Date.now()}`,
      tag: nextIdx === 2 ? 'ARA PAS' : nextIdx === 3 ? 'ŞUT' : 'GOL!',
      subtitle: 'Değişen oyuncuları ve topu yeni yerine sürükleyin.',
      durationSec: 2.6,
      isGoal: false,
      positions: Object.fromEntries(
        Object.entries(last.positions).map(([k, v]) => [Number(k), { x: v.x, z: v.z }]),
      ),
      ball: { ...last.ball },
      ballHeight: last.ballHeight ?? 0.35,
    }
    setProject((prev) => ({ ...prev, keyframes: [...prev.keyframes, newKf] }))
    setActiveKfIdx(project.keyframes.length)
  }

  const handleDeleteKeyframe = (idx: number) => {
    if (project.keyframes.length <= 1) return
    setProject((prev) => ({
      ...prev,
      keyframes: prev.keyframes.filter((_, i) => i !== idx),
      arrows: prev.arrows
        .filter((a) => a.keyframeIdx !== idx)
        .map((a) => (a.keyframeIdx > idx ? { ...a, keyframeIdx: a.keyframeIdx - 1 } : a)),
    }))
    setActiveKfIdx(Math.max(0, idx - 1))
  }

  const handleAddArrow = () => {
    const fId = Number(arrowFromId)
    const tId = arrowToId === 'goal' ? null : Number(arrowToId)
    const newArrow: StudioArrow = {
      id: `ar-${Date.now()}`,
      keyframeIdx: safeKfIdx,
      type: arrowType,
      fromId: Number.isFinite(fId) ? fId : null,
      toId: arrowType === 'zone' || arrowType === 'shot' ? null : tId,
      label:
        arrowLabel.trim() ||
        (arrowType === 'pass'
          ? 'Ara Pas'
          : arrowType === 'run'
            ? 'Koşu Yolu'
            : arrowType === 'shot'
              ? 'Şut'
              : 'Boşluk Alanı'),
    }
    setProject((prev) => ({ ...prev, arrows: [...prev.arrows, newArrow] }))
    setArrowLabel('')
  }

  const handlePickRefVideo = (file: File | null) => {
    if (!file) return
    if (refVideoUrl) URL.revokeObjectURL(refVideoUrl)
    setRefVideoUrl(URL.createObjectURL(file))
    setRefVideoName(file.name)
  }

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(project, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `pozisyon360-${Date.now()}.json`
    document.body.appendChild(a)
    a.click()
    a.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const handleImportJson = (file: File | null) => {
    if (!file) return
    file.text().then((txt) => {
      try {
        const parsed = JSON.parse(txt) as StudioProject
        if (parsed && Array.isArray(parsed.players) && Array.isArray(parsed.keyframes)) {
          setProject(parsed)
          setActiveKfIdx(0)
          setStep(2)
        }
      } catch {
        // gecersiz json sessizce yoksay
      }
    })
  }

  const playerDisplayNames = useMemo(() => {
    const map: Record<number, string> = {}
    for (const p of project.players) map[p.id] = p.name
    return map
  }, [project.players])

  const playerTeamDefaults = useMemo(() => {
    const map: Record<number, number> = {}
    for (const p of project.players) map[p.id] = p.team
    return map
  }, [project.players])

  return (
    <div className="manual-studio">
      {/* Adım Adım İlerleme Çubuğu */}
      <nav className="wizard-stepper" aria-label="Pozisyon oluşturma adımları">
        {(
          [
            [1, '1. Takım'],
            [2, '2. Konum'],
            [3, '3. Ok/Gol'],
            [4, '4. 3D İzle'],
          ] as [WizardStep, string][]
        ).map(([s, label]) => (
          <button
            key={s}
            type="button"
            className={`wizard-step-btn${step === s ? ' is-active' : ''}${step > s ? ' is-done' : ''}`}
            onClick={() => setStep(s)}
          >
            {label}
          </button>
        ))}
      </nav>

      {/* ADIM 1: Takımlar, Formalar, Saha Bölgesi & Şablon */}
      {step === 1 && (
        <section className="panel">
          <div className="panel-header">
            <h2 className="panel-title">Adım 1: Takımlar ve Saha Bölgesi</h2>
            <span className="panel-hint">Rastgele tahmin yok • %100 kontrol</span>
          </div>

          <div className="studio-body" style={{ marginTop: 0, paddingTop: 0, borderTop: 'none' }}>
            <div className="kit-section">
              <div className="kit-label">Hızlı Başlangıç</div>
              <div className="kit-chips">
                <button
                  type="button"
                  className="kit-chip"
                  onClick={() => {
                    setProject(createLeftBoxGoalTemplate())
                    setActiveKfIdx(0)
                    setStep(2)
                  }}
                >
                  Sol Ceza Sahası Gol Şablonu
                </button>
                <button
                  type="button"
                  className="kit-chip"
                  onClick={() => {
                    setProject(createEmptyProject(project.pitchZone))
                    setActiveKfIdx(0)
                    setStep(2)
                  }}
                >
                  Sıfırdan Boş Saha
                </button>
              </div>
            </div>

            <div className="kit-section">
              <div className="kit-label">Pozisyon Başlığı</div>
              <input
                type="text"
                maxLength={60}
                value={project.title}
                onChange={(e) => setProject({ ...project, title: e.target.value })}
                placeholder="ör. Beşiktaş 3-0 Rizespor • Ara pas ve gol"
                className="studio-mini-input"
              />
            </div>

            <div className="kit-section">
              <div className="kit-label">Saha Bölgesi</div>
              <div className="kit-chips">
                {(
                  [
                    ['penalty_left', 'Sol Ceza Sahası'],
                    ['penalty_right', 'Sağ Ceza Sahası'],
                    ['midfield', 'Tam Saha'],
                  ] as [PitchZone, string][]
                ).map(([z, lbl]) => (
                  <button
                    key={z}
                    type="button"
                    className={`kit-chip${project.pitchZone === z ? ' is-selected' : ''}`}
                    onClick={() => setProject({ ...project, pitchZone: z })}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>

            <div className="kit-section">
              <div className="kit-header-row">
                <span className="kit-label">Takım A (Hücum)</span>
                <input
                  type="text"
                  maxLength={24}
                  value={project.teamAName}
                  onChange={(e) => setProject({ ...project, teamAName: e.target.value })}
                  className="studio-mini-input"
                />
              </div>
              <div className="kit-chips">
                {KIT_OPTIONS.map((k) => (
                  <button
                    key={k.id}
                    type="button"
                    className={`kit-chip${project.teamAKitId === k.id ? ' is-selected' : ''}`}
                    onClick={() => setProject({ ...project, teamAKitId: k.id })}
                  >
                    <span
                      className="kit-swatch"
                      style={{
                        background:
                          k.id === 'white' || k.id === 'black' || k.id === 'blue' || k.id === 'red'
                            ? k.primary
                            : `linear-gradient(90deg, ${k.primary} 50%, ${k.secondary} 50%)`,
                      }}
                    />
                    {k.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="kit-section">
              <div className="kit-header-row">
                <span className="kit-label">Takım B (Savunma)</span>
                <input
                  type="text"
                  maxLength={24}
                  value={project.teamBName}
                  onChange={(e) => setProject({ ...project, teamBName: e.target.value })}
                  className="studio-mini-input"
                />
              </div>
              <div className="kit-chips">
                {KIT_OPTIONS.map((k) => (
                  <button
                    key={k.id}
                    type="button"
                    className={`kit-chip${project.teamBKitId === k.id ? ' is-selected' : ''}`}
                    onClick={() => setProject({ ...project, teamBKitId: k.id })}
                  >
                    <span
                      className="kit-swatch"
                      style={{
                        background:
                          k.id === 'white' || k.id === 'black' || k.id === 'blue' || k.id === 'red'
                            ? k.primary
                            : `linear-gradient(90deg, ${k.primary} 50%, ${k.secondary} 50%)`,
                      }}
                    />
                    {k.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="action-row">
              <button type="button" className="btn-primary" onClick={() => setStep(2)}>
                Devam: Oyuncuları Yerleştir →
              </button>
            </div>
          </div>
        </section>
      )}

      {/* ADIM 2: Etkileşimli 2D Saha + Anahtar Kareler + Altta Referans Video Çizim Aracı */}
      {(step === 2 || step === 3) && currentKf && (
        <section className="panel">
          <div className="panel-header">
            <h2 className="panel-title">
              {step === 2
                ? 'Adım 2: Oyuncuları & Topu Sürükle'
                : 'Adım 3: Okları, Anlatımı ve Golü Ayarla'}
            </h2>
            <span className="panel-hint">
              Kare {safeKfIdx + 1}/{project.keyframes.length} • {currentKf.tag}
            </span>
          </div>

          {/* Anahtar Kare Sekmeleri (Pozisyonun Adımları) */}
          <div className="kf-strip">
            {project.keyframes.map((kf, idx) => (
              <button
                key={kf.id}
                type="button"
                className={`kf-pill${idx === safeKfIdx ? ' is-active' : ''}${kf.isGoal ? ' is-goal' : ''}`}
                onClick={() => setActiveKfIdx(idx)}
              >
                {idx + 1}. {kf.tag}
              </button>
            ))}
            <button type="button" className="kf-pill kf-add" onClick={handleAddKeyframe}>
              + Sonraki Kare
            </button>
          </div>

          {/* Etkileşimli 2D Taktik Tahta */}
          <div className="board-wrap">
            <canvas
              ref={boardCanvasRef}
              className="pitch-board-canvas"
              onPointerDown={handleBoardDown}
              onPointerMove={handleBoardMove}
              onPointerUp={handleBoardUp}
              onPointerCancel={handleBoardUp}
            />
            <div className="board-hint">
              {boardMode === 'move'
                ? 'Oyuncuları veya beyaz topu parmağınla sürükle'
                : 'Eklemek için sahada istediğin noktaya dokun'}
            </div>
          </div>

          {step === 2 && (
            <>
              <div className="kit-chips" style={{ marginTop: 10 }}>
                {(
                  [
                    ['move', 'Sürükle / Seç'],
                    ['addA', `+ ${project.teamAName}`],
                    ['addB', `+ ${project.teamBName}`],
                    ['addGK', '+ Kaleci'],
                  ] as [BoardMode, string][]
                ).map(([m, lbl]) => (
                  <button
                    key={m}
                    type="button"
                    className={`kit-chip${boardMode === m ? ' is-selected' : ''}`}
                    onClick={() => setBoardMode(m)}
                  >
                    {lbl}
                  </button>
                ))}
              </div>

              {selectedPlayer && (
                <div className="selected-player-card">
                  <div className="kit-label">Seçili Oyuncu</div>
                  <div className="draw-form-row">
                    <input
                      type="text"
                      maxLength={14}
                      value={selectedPlayer.name}
                      onChange={(e) => {
                        const val = e.target.value
                        setProject((prev) => ({
                          ...prev,
                          players: prev.players.map((p) =>
                            p.id === selectedPlayer.id ? { ...p, name: val } : p,
                          ),
                        }))
                      }}
                      placeholder="Oyuncu adı"
                      className="studio-mini-input"
                    />
                    <input
                      type="number"
                      min={1}
                      max={99}
                      value={selectedPlayer.number}
                      onChange={(e) => {
                        const num = Math.max(1, Math.min(99, parseInt(e.target.value || '1', 10)))
                        setProject((prev) => ({
                          ...prev,
                          players: prev.players.map((p) =>
                            p.id === selectedPlayer.id ? { ...p, number: num } : p,
                          ),
                        }))
                      }}
                      className="studio-mini-input num-input"
                      aria-label="Forma numarası"
                    />
                    <button
                      type="button"
                      className="event-del-btn"
                      onClick={() => {
                        if (project.players.length <= 1) return
                        setProject((prev) => ({
                          ...prev,
                          players: prev.players.filter((p) => p.id !== selectedPlayer.id),
                          arrows: prev.arrows.filter(
                            (a) => a.fromId !== selectedPlayer.id && a.toId !== selectedPlayer.id,
                          ),
                        }))
                        setSelectedPlayerId(project.players[0]?.id ?? null)
                      }}
                    >
                      Sil
                    </button>
                  </div>
                </div>
              )}

              <div className="wizard-nav-row">
                <button type="button" className="btn-secondary" onClick={() => setStep(1)}>
                  ← Takımlar
                </button>
                <button type="button" className="btn-primary" onClick={() => setStep(3)}>
                  Devam: Oklar & Gol →
                </button>
              </div>
            </>
          )}

          {step === 3 && (
            <div className="studio-body" style={{ marginTop: 12 }}>
              {/* Bu Karenin Etiketi, Süresi, GOL Anahtarı & Altyazısı */}
              <div className="kit-section">
                <div className="kit-header-row">
                  <span className="kit-label">Kare {safeKfIdx + 1} Başlığı ve Gol</span>
                  {project.keyframes.length > 1 && (
                    <button
                      type="button"
                      className="event-del-btn"
                      onClick={() => handleDeleteKeyframe(safeKfIdx)}
                    >
                      Kareyi Sil
                    </button>
                  )}
                </div>
                <div className="kit-chips">
                  {TAG_OPTIONS.map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      className={`kit-chip${currentKf.tag === tag ? ' is-selected' : ''}`}
                      onClick={() =>
                        setProject((prev) => ({
                          ...prev,
                          keyframes: prev.keyframes.map((k, idx) =>
                            idx === safeKfIdx
                              ? { ...k, tag, isGoal: tag === 'GOL!' ? true : k.isGoal }
                              : k,
                          ),
                        }))
                      }
                    >
                      {tag}
                    </button>
                  ))}
                </div>
                <textarea
                  rows={2}
                  value={currentKf.subtitle}
                  onChange={(e) => {
                    const val = e.target.value
                    setProject((prev) => ({
                      ...prev,
                      keyframes: prev.keyframes.map((k, idx) =>
                        idx === safeKfIdx ? { ...k, subtitle: val } : k,
                      ),
                    }))
                  }}
                  placeholder="Bu karede ne oluyor? (ör. Forvet araya kaçıp topu ağlara gönderiyor!)"
                  className="studio-mini-input studio-textarea"
                />
                <div className="draw-form-row">
                  <label className="goal-toggle-chip">
                    <input
                      type="checkbox"
                      checked={currentKf.isGoal}
                      onChange={(e) => {
                        const checked = e.target.checked
                        setProject((prev) => ({
                          ...prev,
                          keyframes: prev.keyframes.map((k, idx) =>
                            idx === safeKfIdx
                              ? {
                                  ...k,
                                  isGoal: checked,
                                  ball: checked
                                    ? {
                                        x: prev.pitchZone === 'penalty_right' ? 106.1 : -1.1,
                                        z: 33.4,
                                      }
                                    : k.ball,
                                }
                              : k,
                          ),
                        }))
                      }}
                    />
                    <span>Bu karede GOL olsun (top ağlara gider!)</span>
                  </label>
                  <select
                    className="studio-mini-input dur-select"
                    value={currentKf.durationSec}
                    onChange={(e) => {
                      const val = parseFloat(e.target.value)
                      setProject((prev) => ({
                        ...prev,
                        keyframes: prev.keyframes.map((k, idx) =>
                          idx === safeKfIdx ? { ...k, durationSec: val } : k,
                        ),
                      }))
                    }}
                  >
                    <option value={1.8}>1.8 sn</option>
                    <option value={2.6}>2.6 sn</option>
                    <option value={3.4}>3.4 sn</option>
                    <option value={4.2}>4.2 sn</option>
                  </select>
                </div>
              </div>

              {/* Bu Kareye Ok / Bölge Çiz */}
              <div className="kit-section">
                <div className="kit-label">Kare {safeKfIdx + 1} İçin 3D Ok / Bölge Ekle</div>
                <div className="kit-chips">
                  {(
                    [
                      ['pass', 'Sarı Pas Oku'],
                      ['run', 'Mavi Koşu Oku'],
                      ['shot', 'Turuncu Şut Oku'],
                      ['zone', 'Tehlike Bölgesi'],
                    ] as [StudioArrow['type'], string][]
                  ).map(([tp, lbl]) => (
                    <button
                      key={tp}
                      type="button"
                      className={`kit-chip${arrowType === tp ? ' is-selected' : ''}`}
                      onClick={() => setArrowType(tp)}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
                <div className="draw-form-row">
                  <select
                    className="studio-mini-input"
                    value={arrowFromId}
                    onChange={(e) => setArrowFromId(e.target.value)}
                  >
                    {project.players.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} (#{p.number})
                      </option>
                    ))}
                  </select>
                  {arrowType !== 'zone' && arrowType !== 'shot' && (
                    <select
                      className="studio-mini-input"
                      value={arrowToId}
                      onChange={(e) => setArrowToId(e.target.value)}
                    >
                      <option value="goal">→ Kale</option>
                      {project.players.map((p) => (
                        <option key={p.id} value={p.id}>
                          → {p.name} (#{p.number})
                        </option>
                      ))}
                    </select>
                  )}
                  <button type="button" className="btn-secondary draw-add-btn" onClick={handleAddArrow}>
                    + Ok Ekle
                  </button>
                </div>

                {project.arrows.filter((a) => a.keyframeIdx === safeKfIdx).length > 0 && (
                  <div className="event-chips-list">
                    {project.arrows
                      .filter((a) => a.keyframeIdx === safeKfIdx)
                      .map((ar) => (
                        <div className="event-item-row" key={ar.id}>
                          <div className="event-jump-btn">
                            <span className={`event-dot event-dot-${ar.type}`} />
                            <span>{ar.label}</span>
                          </div>
                          <button
                            type="button"
                            className="event-del-btn"
                            onClick={() =>
                              setProject((prev) => ({
                                ...prev,
                                arrows: prev.arrows.filter((x) => x.id !== ar.id),
                              }))
                            }
                          >
                            Sil
                          </button>
                        </div>
                      ))}
                  </div>
                )}
              </div>

              <div className="wizard-nav-row">
                <button type="button" className="btn-secondary" onClick={() => setStep(2)}>
                  ← Konumlar
                </button>
                <button type="button" className="btn-primary" onClick={() => setStep(4)}>
                  3D Animasyonu İzle →
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {/* ADIM 4: Kusursuz 60 FPS Pozisyon 360 3D Animasyon & Video Kaydet */}
      {step === 4 && (
        <section className="panel">
          <div className="panel-header">
            <h2 className="panel-title">Adım 4: Canlı 3D Pozisyon 360</h2>
            <span className="panel-hint">
              {project.keyframes.length} kare • {compiledTracking.duration_sec} sn
            </span>
          </div>

          <Stadium3DViewer
            tracking={compiledTracking}
            initialTeamAName={project.teamAName}
            initialTeamBName={project.teamBName}
            initialTeamAKitId={project.teamAKitId}
            initialTeamBKitId={project.teamBKitId}
            initialPlayerNames={playerDisplayNames}
            initialTeamOverrides={playerTeamDefaults}
            compactStudio
          />

          <div className="wizard-nav-row" style={{ marginTop: 12 }}>
            <button type="button" className="btn-secondary" onClick={() => setStep(2)}>
              ← Düzenlemeye Dön
            </button>
            <button type="button" className="btn-secondary" onClick={handleExportJson}>
              Projeyi Kaydet (.json)
            </button>
          </div>
          <div className="json-import-row">
            <input
              ref={jsonInputRef}
              type="file"
              accept="application/json,.json"
              className="sr-input"
              onChange={(e) => handleImportJson(e.target.files?.[0] ?? null)}
            />
            <button
              type="button"
              className="server-reset-link"
              onClick={() => jsonInputRef.current?.click()}
            >
              Kaydedilmiş pozisyon (.json) aç
            </button>
          </div>
        </section>
      )}

      {/* ALTTA HER ZAMAN ERİŞİLEBİLİR REFERANS VİDEO & ELLE ÇİZİM ARACI */}
      <section className="panel">
        <VideoTelestrator
          videoUrl={refVideoUrl}
          videoFileName={refVideoName}
          onPickVideo={handlePickRefVideo}
          compact={step === 4}
        />
      </section>
    </div>
  )
}
