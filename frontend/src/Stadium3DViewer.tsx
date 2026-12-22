import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import type {
  CommentaryBeat,
  TrackingFrame,
  TrackingPayload,
  TrackingPlayerFrame,
} from './types'

type CameraPreset = 'pozisyon360' | 'broadcast' | 'topdown' | 'free'
type KitPattern = 'solid' | 'stripes' | 'halves'

interface KitPreset {
  id: string
  label: string
  primary: string
  secondary: string
  shorts: string
  pattern: KitPattern
}

const KIT_PRESETS: KitPreset[] = [
  { id: 'white', label: 'Beyaz', primary: '#f8fafc', secondary: '#111827', shorts: '#111827', pattern: 'solid' },
  { id: 'black', label: 'Siyah', primary: '#18181b', secondary: '#f8fafc', shorts: '#f8fafc', pattern: 'solid' },
  { id: 'gs', label: 'Sarı-Kırmızı', primary: '#facc15', secondary: '#dc2626', shorts: '#ffffff', pattern: 'halves' },
  { id: 'fb', label: 'Sarı-Lacivert', primary: '#facc15', secondary: '#1e3a8a', shorts: '#1e3a8a', pattern: 'stripes' },
  { id: 'ts', label: 'Bordo-Mavi', primary: '#7f1d1d', secondary: '#0ea5e9', shorts: '#0ea5e9', pattern: 'stripes' },
  { id: 'rize', label: 'Mavi-Yeşil', primary: '#1d4ed8', secondary: '#16a34a', shorts: '#1d4ed8', pattern: 'stripes' },
  { id: 'red', label: 'Kırmızı', primary: '#dc2626', secondary: '#ffffff', shorts: '#ffffff', pattern: 'solid' },
  { id: 'blue', label: 'Mavi', primary: '#2563eb', secondary: '#ffffff', shorts: '#ffffff', pattern: 'solid' },
]

interface Stadium3DViewerProps {
  tracking: TrackingPayload
  trackingDownloadUrl?: string | null
}

interface PlayerRig {
  group: THREE.Group
  torsoMat: THREE.MeshStandardMaterial
  shortsMat: THREE.MeshStandardMaterial
  socksMat: THREE.MeshStandardMaterial
  ringMat: THREE.MeshBasicMaterial
  spotlightRing: THREE.Mesh
  leftLeg: THREE.Object3D
  rightLeg: THREE.Object3D
  leftArm: THREE.Object3D
  rightArm: THREE.Object3D
  arrow: THREE.Group
  labelSprite: THREE.Sprite
  appliedKey: string
}

const PITCH_LEN = 105
const PITCH_WID = 68

function createPitchTexture(): THREE.CanvasTexture {
  const w = 2048
  const h = 1326
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')!

  const stripes = 18
  const stripeW = w / stripes
  for (let i = 0; i < stripes; i++) {
    ctx.fillStyle = i % 2 === 0 ? '#277434' : '#21652c'
    ctx.fillRect(i * stripeW, 0, stripeW + 1, h)
  }

  ctx.fillStyle = 'rgba(255,255,255,0.025)'
  for (let i = 0; i < 4000; i++) {
    ctx.fillRect(Math.random() * w, Math.random() * h, 2, 2)
  }

  const sx = (m: number) => (m / PITCH_LEN) * w
  const sy = (m: number) => (m / PITCH_WID) * h

  ctx.strokeStyle = 'rgba(244, 249, 245, 0.92)'
  ctx.fillStyle = 'rgba(244, 249, 245, 0.92)'
  ctx.lineWidth = 6

  ctx.strokeRect(sx(0.4), sy(0.4), sx(PITCH_LEN - 0.8), sy(PITCH_WID - 0.8))

  ctx.beginPath()
  ctx.moveTo(sx(PITCH_LEN / 2), sy(0.4))
  ctx.lineTo(sx(PITCH_LEN / 2), sy(PITCH_WID - 0.4))
  ctx.stroke()

  ctx.beginPath()
  ctx.arc(sx(PITCH_LEN / 2), sy(PITCH_WID / 2), sx(9.15), 0, Math.PI * 2)
  ctx.stroke()

  ctx.beginPath()
  ctx.arc(sx(PITCH_LEN / 2), sy(PITCH_WID / 2), 9, 0, Math.PI * 2)
  ctx.fill()

  const drawPenaltyEnd = (isRight: boolean) => {
    const xGoal = isRight ? PITCH_LEN - 0.4 : 0.4
    const dir = isRight ? -1 : 1
    const penW = 40.32
    const sixW = 18.32
    const penY = (PITCH_WID - penW) / 2
    const sixY = (PITCH_WID - sixW) / 2

    ctx.strokeRect(
      sx(isRight ? PITCH_LEN - 16.5 : 0.4),
      sy(penY),
      sx(16.1),
      sy(penW),
    )
    ctx.strokeRect(
      sx(isRight ? PITCH_LEN - 5.5 : 0.4),
      sy(sixY),
      sx(5.1),
      sy(sixW),
    )

    const spotX = xGoal + dir * 11
    ctx.beginPath()
    ctx.arc(sx(spotX), sy(PITCH_WID / 2), 7, 0, Math.PI * 2)
    ctx.fill()

    ctx.beginPath()
    if (isRight) {
      ctx.arc(sx(spotX), sy(PITCH_WID / 2), sx(9.15), Math.PI * 0.72, Math.PI * 1.28)
    } else {
      ctx.arc(sx(spotX), sy(PITCH_WID / 2), sx(9.15), -Math.PI * 0.28, Math.PI * 0.28)
    }
    ctx.stroke()
  }

  drawPenaltyEnd(false)
  drawPenaltyEnd(true)

  const tex = new THREE.CanvasTexture(canvas)
  tex.anisotropy = 8
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

function createJerseyTexture(kit: KitPreset, trackId: number): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = 256
  c.height = 128
  const ctx = c.getContext('2d')!

  if (kit.pattern === 'stripes') {
    const count = 8
    const sw = c.width / count
    for (let i = 0; i < count; i++) {
      ctx.fillStyle = i % 2 === 0 ? kit.primary : kit.secondary
      ctx.fillRect(i * sw, 0, sw + 1, c.height)
    }
  } else if (kit.pattern === 'halves') {
    ctx.fillStyle = kit.primary
    ctx.fillRect(0, 0, c.width / 2, c.height)
    ctx.fillStyle = kit.secondary
    ctx.fillRect(c.width / 2, 0, c.width / 2, c.height)
  } else {
    ctx.fillStyle = kit.primary
    ctx.fillRect(0, 0, c.width, c.height)
    // Ince yaka & omuz seridi
    ctx.fillStyle = kit.secondary
    ctx.fillRect(0, 0, c.width, 12)
  }

  // Sirt numarasi (forma arkasinda)
  const numStr = String(trackId % 100)
  const isLight =
    kit.primary.toLowerCase() === '#f8fafc' ||
    kit.primary.toLowerCase() === '#facc15'
  ctx.fillStyle = isLight ? '#0f172a' : '#f8fafc'
  ctx.font = 'bold 54px -apple-system, BlinkMacSystemFont, sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(numStr, c.width * 0.75, c.height * 0.56)

  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

function updateBadgeTexture(
  sprite: THREE.Sprite,
  label: string,
  dotHex: string,
  highlighted: boolean,
): void {
  const cleanLabel = label.trim().slice(0, 14) || '#?'
  const c = document.createElement('canvas')
  c.width = 320
  c.height = 76
  const ctx = c.getContext('2d')!

  ctx.font = 'bold 30px -apple-system, BlinkMacSystemFont, sans-serif'
  const textW = Math.min(220, ctx.measureText(cleanLabel).width)
  const pillW = Math.max(106, textW + 64)
  const pillH = 52
  const x0 = (c.width - pillW) / 2
  const y0 = (c.height - pillH) / 2

  ctx.clearRect(0, 0, c.width, c.height)
  ctx.fillStyle = highlighted
    ? 'rgba(20, 28, 38, 0.96)'
    : 'rgba(13, 19, 27, 0.88)'
  ctx.strokeStyle = highlighted ? '#facc15' : 'rgba(255, 255, 255, 0.30)'
  ctx.lineWidth = highlighted ? 4 : 2.5

  ctx.beginPath()
  ctx.roundRect(x0, y0, pillW, pillH, pillH / 2)
  ctx.fill()
  ctx.stroke()

  // Takim renk noktasi
  ctx.fillStyle = dotHex
  ctx.beginPath()
  ctx.arc(x0 + 24, c.height / 2, 9, 0, Math.PI * 2)
  ctx.fill()

  ctx.fillStyle = '#f8fafc'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.fillText(cleanLabel, x0 + 42, c.height / 2 + 1)

  const mat = sprite.material as THREE.SpriteMaterial
  if (mat.map) mat.map.dispose()
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  mat.map = tex
  mat.needsUpdate = true
}

function buildGoal(xPos: number, facingDir: number): THREE.Group {
  const group = new THREE.Group()
  const postMat = new THREE.MeshStandardMaterial({
    color: 0xf8fafc,
    roughness: 0.35,
    metalness: 0.2,
  })
  const netMat = new THREE.MeshBasicMaterial({
    color: 0xe2e8f0,
    wireframe: true,
    transparent: true,
    opacity: 0.26,
  })

  const goalW = 7.32
  const goalH = 2.44
  const depth = 2.2

  const postGeo = new THREE.CylinderGeometry(0.08, 0.08, goalH, 10)
  const leftPost = new THREE.Mesh(postGeo, postMat)
  leftPost.position.set(0, goalH / 2, -goalW / 2)
  leftPost.castShadow = true
  group.add(leftPost)

  const rightPost = new THREE.Mesh(postGeo, postMat)
  rightPost.position.set(0, goalH / 2, goalW / 2)
  rightPost.castShadow = true
  group.add(rightPost)

  const crossbarGeo = new THREE.CylinderGeometry(0.08, 0.08, goalW, 10)
  crossbarGeo.rotateX(Math.PI / 2)
  const crossbar = new THREE.Mesh(crossbarGeo, postMat)
  crossbar.position.set(0, goalH, 0)
  crossbar.castShadow = true
  group.add(crossbar)

  const backNet = new THREE.Mesh(new THREE.PlaneGeometry(goalW, goalH, 14, 5), netMat)
  backNet.rotation.y = Math.PI / 2
  backNet.position.set(-facingDir * depth, goalH / 2, 0)
  group.add(backNet)

  const roofNet = new THREE.Mesh(new THREE.PlaneGeometry(depth, goalW, 4, 14), netMat)
  roofNet.rotation.x = Math.PI / 2
  roofNet.position.set(-facingDir * (depth / 2), goalH, 0)
  group.add(roofNet)

  group.position.set(xPos, 0, PITCH_WID / 2)
  return group
}

function build3DPlayer(
  trackId: number,
  kit: KitPreset,
  label: string,
): PlayerRig {
  const group = new THREE.Group()

  const kitTex = createJerseyTexture(kit, trackId)
  const torsoMat = new THREE.MeshStandardMaterial({ map: kitTex, roughness: 0.5 })
  const shortsMat = new THREE.MeshStandardMaterial({ color: kit.shorts, roughness: 0.6 })
  const socksMat = new THREE.MeshStandardMaterial({ color: kit.primary, roughness: 0.7 })
  const skinMat = new THREE.MeshStandardMaterial({ color: 0xe6b89c, roughness: 0.65 })
  const hairMat = new THREE.MeshStandardMaterial({ color: 0x1e1b18, roughness: 0.8 })
  const bootMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.4 })

  // Ayak halkasi
  const ringGeo = new THREE.RingGeometry(0.62, 0.82, 28)
  ringGeo.rotateX(-Math.PI / 2)
  const ringMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(kit.primary),
    transparent: true,
    opacity: 0.85,
    side: THREE.DoubleSide,
  })
  const ring = new THREE.Mesh(ringGeo, ringMat)
  ring.position.y = 0.04
  group.add(ring)

  // Odak oyuncusu altin vurgu halkasi
  const spotGeo = new THREE.RingGeometry(0.92, 1.32, 32)
  spotGeo.rotateX(-Math.PI / 2)
  const spotMat = new THREE.MeshBasicMaterial({
    color: 0xfacc15,
    transparent: true,
    opacity: 0.9,
    side: THREE.DoubleSide,
  })
  const spotlightRing = new THREE.Mesh(spotGeo, spotMat)
  spotlightRing.position.y = 0.06
  spotlightRing.visible = false
  group.add(spotlightRing)

  // Govde (desenli + sirt numarali 3D forma)
  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.33, 0.27, 0.74, 14), torsoMat)
  torso.position.y = 1.24
  torso.castShadow = true
  group.add(torso)

  // Sort
  const shorts = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.30, 0.32, 12), shortsMat)
  shorts.position.y = 0.78
  shorts.castShadow = true
  group.add(shorts)

  // Kafa + sac
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.22, 12, 12), skinMat)
  head.position.y = 1.82
  head.castShadow = true
  group.add(head)

  const hair = new THREE.Mesh(
    new THREE.SphereGeometry(0.23, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.55),
    hairMat,
  )
  hair.position.y = 1.85
  group.add(hair)

  // Hareketli bacaklar + tozluk + krampon
  const makeLeg = (xOff: number) => {
    const pivot = new THREE.Group()
    pivot.position.set(xOff, 0.72, 0)
    const thigh = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.08, 0.28, 8), skinMat)
    thigh.position.y = -0.14
    pivot.add(thigh)
    const sock = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.075, 0.34, 8), socksMat)
    sock.position.y = -0.45
    sock.castShadow = true
    pivot.add(sock)
    const boot = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.12, 0.28), bootMat)
    boot.position.set(0, -0.64, 0.05)
    pivot.add(boot)
    return pivot
  }

  const leftLeg = makeLeg(-0.14)
  const rightLeg = makeLeg(0.14)
  group.add(leftLeg, rightLeg)

  // Hareketli kollar
  const makeArm = (xOff: number) => {
    const pivot = new THREE.Group()
    pivot.position.set(xOff, 1.52, 0)
    const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.088, 0.078, 0.26, 8), torsoMat)
    sleeve.position.y = -0.13
    pivot.add(sleeve)
    const forearm = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.055, 0.34, 8), skinMat)
    forearm.position.y = -0.40
    pivot.add(forearm)
    return pivot
  }

  const leftArm = makeArm(-0.39)
  const rightArm = makeArm(0.39)
  group.add(leftArm, rightArm)

  // 3D Parlak Sari Zemin Oku
  const arrow = new THREE.Group()
  const arrowMat = new THREE.MeshBasicMaterial({
    color: 0xfacc15,
    side: THREE.DoubleSide,
  })
  const shaftGeo = new THREE.PlaneGeometry(0.28, 1.0)
  shaftGeo.rotateX(-Math.PI / 2)
  const shaft = new THREE.Mesh(shaftGeo, arrowMat)
  shaft.position.set(0, 0.08, 1.35)
  arrow.add(shaft)

  const tipGeo = new THREE.ConeGeometry(0.42, 0.85, 3)
  tipGeo.rotateX(Math.PI / 2)
  const tip = new THREE.Mesh(tipGeo, arrowMat)
  tip.position.set(0, 0.09, 2.2)
  arrow.add(tip)
  arrow.visible = false
  group.add(arrow)

  const mat = new THREE.SpriteMaterial({ transparent: true, depthTest: false })
  const labelSprite = new THREE.Sprite(mat)
  labelSprite.scale.set(4.0, 0.95, 1)
  labelSprite.position.set(0, 2.72, 0)
  labelSprite.renderOrder = 10
  updateBadgeTexture(labelSprite, label, kit.primary, false)
  group.add(labelSprite)

  return {
    group,
    torsoMat,
    shortsMat,
    socksMat,
    ringMat,
    spotlightRing,
    leftLeg,
    rightLeg,
    leftArm,
    rightArm,
    arrow,
    labelSprite,
    appliedKey: `${kit.id}|${label}|0`,
  }
}

function guessKitFromHex(hex: string | undefined, fallbackId: string): KitPreset {
  if (!hex) return KIT_PRESETS.find((k) => k.id === fallbackId) || KIT_PRESETS[0]
  const c = new THREE.Color(hex)
  const lum = c.r * 0.299 + c.g * 0.587 + c.b * 0.114
  if (lum > 0.72) return KIT_PRESETS[0] // Beyaz
  if (c.r > 0.65 && c.g < 0.35 && c.b < 0.35) return KIT_PRESETS[6] // Kirmizi
  if (c.b > 0.55 && c.r < 0.4) return KIT_PRESETS[7] // Mavi
  return KIT_PRESETS.find((k) => k.id === fallbackId) || KIT_PRESETS[7]
}

export default function Stadium3DViewer({
  tracking,
  trackingDownloadUrl,
}: Stadium3DViewerProps) {
  const mountRef = useRef<HTMLDivElement | null>(null)
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>('pozisyon360')
  const [isPlaying, setIsPlaying] = useState(true)
  const [speed, setSpeed] = useState(1)
  const [currentTime, setCurrentTime] = useState(0)
  const [voiceEnabled, setVoiceEnabled] = useState(false)
  const [showStudio, setShowStudio] = useState(true)

  // Gercek takim isimleri ve formalari (kullanici aninda degistirebilir)
  const [teamAName, setTeamAName] = useState('Takım A')
  const [teamBName, setTeamBName] = useState('Takım B')
  const [teamAKitId, setTeamAKitId] = useState<string>(() =>
    guessKitFromHex(tracking.teams?.['0']?.color, 'white').id,
  )
  const [teamBKitId, setTeamBKitId] = useState<string>(() => {
    const aId = guessKitFromHex(tracking.teams?.['0']?.color, 'white').id
    const bGuess = guessKitFromHex(tracking.teams?.['1']?.color, 'rize').id
    return bGuess === aId ? 'blue' : bGuess
  })

  // Oyuncu isimleri ve manuel takim duzeltmeleri
  const [playerNames, setPlayerNames] = useState<Record<number, string>>({})
  const [teamOverrides, setTeamOverrides] = useState<Record<number, number>>({})
  const [customBeats, setCustomBeats] = useState<CommentaryBeat[]>(
    () => tracking.commentary?.beats || [],
  )

  useEffect(() => {
    setCustomBeats(tracking.commentary?.beats || [])
  }, [tracking])

  const teamAKit = useMemo(
    () => KIT_PRESETS.find((k) => k.id === teamAKitId) || KIT_PRESETS[0],
    [teamAKitId],
  )
  const teamBKit = useMemo(
    () => KIT_PRESETS.find((k) => k.id === teamBKitId) || KIT_PRESETS[7],
    [teamBKitId],
  )

  const keyPlayers = useMemo(() => {
    if (tracking.commentary?.key_players?.length) {
      return tracking.commentary.key_players.slice(0, 8)
    }
    const counts = new Map<number, { id: number; team: number; frames: number; max_speed: number }>()
    for (const fr of tracking.frames) {
      for (const p of fr.players) {
        const cur = counts.get(p.id) || { id: p.id, team: p.team, frames: 0, max_speed: 0 }
        cur.frames += 1
        cur.max_speed = Math.max(cur.max_speed, Math.hypot(p.vx, p.vz))
        counts.set(p.id, cur)
      }
    }
    return Array.from(counts.values())
      .sort((a, b) => b.frames - a.frames)
      .slice(0, 8)
  }, [tracking])

  // Aktif zaman dilimindeki taktik anlatim fazini bul ve {p:ID} isimlerini coz
  const activeBeatIdx = useMemo(() => {
    if (!customBeats.length) return -1
    const idx = customBeats.findIndex(
      (b) => currentTime >= b.start && currentTime <= b.end + 0.05,
    )
    return idx >= 0 ? idx : customBeats.length - 1
  }, [customBeats, currentTime])

  const resolveCommentaryText = (raw: string) => {
    let out = raw.replace(/\{p:(\d+)\}/g, (_, idStr: string) => {
      const id = Number(idStr)
      return playerNames[id]?.trim() || `#${id}`
    })
    out = out.replaceAll('Takım A', teamAName.trim() || 'Takım A')
    out = out.replaceAll('Takım B', teamBName.trim() || 'Takım B')
    return out
  }

  const activeBeat = activeBeatIdx >= 0 ? customBeats[activeBeatIdx] : null
  const activeSubtitle = activeBeat
    ? resolveCommentaryText(activeBeat.text)
    : tracking.title || 'Pozisyon analizi'

  // Ucretsiz Turkce Sesli Anlatim (iPhone Safari Web Speech API)
  const lastSpokenIdxRef = useRef<number>(-1)
  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return
    if (!voiceEnabled || !isPlaying || activeBeatIdx < 0 || !activeBeat) {
      if (!voiceEnabled) {
        window.speechSynthesis.cancel()
        lastSpokenIdxRef.current = -1
      }
      return
    }
    if (lastSpokenIdxRef.current === activeBeatIdx) return
    lastSpokenIdxRef.current = activeBeatIdx
    window.speechSynthesis.cancel()
    const utter = new SpeechSynthesisUtterance(activeSubtitle)
    utter.lang = 'tr-TR'
    utter.rate = 1.05
    window.speechSynthesis.speak(utter)
  }, [voiceEnabled, isPlaying, activeBeatIdx, activeBeat, activeSubtitle])

  useEffect(() => {
    return () => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel()
      }
    }
  }, [])

  // Three.js canli referanslari (yeniden sahne kurmadan aninda guncelleme)
  const presetRef = useRef<CameraPreset>(cameraPreset)
  const playingRef = useRef<boolean>(isPlaying)
  const speedRef = useRef<number>(speed)
  const timeRef = useRef<number>(0)
  const orbitRef = useRef({ yaw: -0.45, pitch: 0.48, dist: 38 })
  const kitARef = useRef<KitPreset>(teamAKit)
  const kitBRef = useRef<KitPreset>(teamBKit)
  const namesRef = useRef<Record<number, string>>(playerNames)
  const teamOvRef = useRef<Record<number, number>>(teamOverrides)
  const focusPlayerIdRef = useRef<number | null>(activeBeat?.focus_player_id ?? null)

  useEffect(() => { presetRef.current = cameraPreset }, [cameraPreset])
  useEffect(() => { playingRef.current = isPlaying }, [isPlaying])
  useEffect(() => { speedRef.current = speed }, [speed])
  useEffect(() => { kitARef.current = teamAKit }, [teamAKit])
  useEffect(() => { kitBRef.current = teamBKit }, [teamBKit])
  useEffect(() => { namesRef.current = playerNames }, [playerNames])
  useEffect(() => { teamOvRef.current = teamOverrides }, [teamOverrides])
  useEffect(() => {
    focusPlayerIdRef.current = activeBeat?.focus_player_id ?? null
  }, [activeBeat])

  const duration = Math.max(0.5, tracking.duration_sec || 1)

  useEffect(() => {
    const container = mountRef.current
    if (!container) return

    const scene = new THREE.Scene()
    scene.background = new THREE.Color('#09111b')
    scene.fog = new THREE.FogExp2('#09111b', 0.0052)

    const width = container.clientWidth || 360
    const height = container.clientHeight || 520
    const camera = new THREE.PerspectiveCamera(46, width / height, 0.5, 320)

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    renderer.setSize(width, height)
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.PCFSoftShadowMap
    container.innerHTML = ''
    container.appendChild(renderer.domElement)

    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x164e24, 0.9)
    scene.add(hemi)

    const sun = new THREE.DirectionalLight(0xfffbeb, 1.4)
    sun.position.set(52, 62, 10)
    sun.castShadow = true
    sun.shadow.mapSize.width = 1024
    sun.shadow.mapSize.height = 1024
    sun.shadow.camera.near = 10
    sun.shadow.camera.far = 160
    sun.shadow.camera.left = -65
    sun.shadow.camera.right = 65
    sun.shadow.camera.top = 55
    sun.shadow.camera.bottom = -55
    scene.add(sun)

    const apron = new THREE.Mesh(
      new THREE.PlaneGeometry(PITCH_LEN + 26, PITCH_WID + 24),
      new THREE.MeshStandardMaterial({ color: 0x184b22, roughness: 0.92 }),
    )
    apron.rotation.x = -Math.PI / 2
    apron.position.set(PITCH_LEN / 2, -0.02, PITCH_WID / 2)
    apron.receiveShadow = true
    scene.add(apron)

    const pitchTex = createPitchTexture()
    const pitch = new THREE.Mesh(
      new THREE.PlaneGeometry(PITCH_LEN, PITCH_WID),
      new THREE.MeshStandardMaterial({ map: pitchTex, roughness: 0.85 }),
    )
    pitch.rotation.x = -Math.PI / 2
    pitch.position.set(PITCH_LEN / 2, 0, PITCH_WID / 2)
    pitch.receiveShadow = true
    scene.add(pitch)

    scene.add(buildGoal(0.3, 1))
    scene.add(buildGoal(PITCH_LEN - 0.3, -1))

    // 3D Savunma hatti cizgisi (kesikli acik mavi taktik cizgi)
    const defLineGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0.12, 2),
      new THREE.Vector3(0, 0.12, PITCH_WID - 2),
    ])
    const defLineMat = new THREE.LineDashedMaterial({
      color: 0x38bdf8,
      dashSize: 1.6,
      gapSize: 1.1,
      transparent: true,
      opacity: 0.78,
    })
    const defLine = new THREE.Line(defLineGeo, defLineMat)
    defLine.computeLineDistances()
    defLine.visible = false
    scene.add(defLine)

    // Tribunler & projektorler
    const standMat = new THREE.MeshStandardMaterial({ color: 0x151f2b, roughness: 0.9 })
    const boardMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.5 })
    const addStandSide = (x: number, z: number, lenX: number, lenZ: number, tiers = 3) => {
      const board = new THREE.Mesh(new THREE.BoxGeometry(lenX, 1.1, lenZ), boardMat)
      board.position.set(x, 0.55, z)
      scene.add(board)
      for (let t = 0; t < tiers; t++) {
        const offset = 3.2 + t * 3.6
        const sx = lenX > lenZ ? lenX + 6 : 3.2
        const sz = lenX > lenZ ? 3.2 : lenZ + 6
        const tx = lenX > lenZ ? x : x + Math.sign(x - PITCH_LEN / 2) * offset
        const tz = lenX > lenZ ? z + Math.sign(z - PITCH_WID / 2) * offset : z
        const tier = new THREE.Mesh(new THREE.BoxGeometry(sx, 2.2 + t * 2.2, sz), standMat)
        tier.position.set(tx, (2.2 + t * 2.2) / 2, tz)
        scene.add(tier)
      }
    }
    addStandSide(PITCH_LEN / 2, -5.5, PITCH_LEN + 8, 0.7)
    addStandSide(PITCH_LEN / 2, PITCH_WID + 5.5, PITCH_LEN + 8, 0.7)
    addStandSide(-6.5, PITCH_WID / 2, 0.7, PITCH_WID + 8)
    addStandSide(PITCH_LEN + 6.5, PITCH_WID / 2, 0.7, PITCH_WID + 8)

    const towerMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.6 })
    const lampMat = new THREE.MeshBasicMaterial({ color: 0xfef9c3 })
    for (const [cx, cz] of [
      [-10, -10],
      [PITCH_LEN + 10, -10],
      [-10, PITCH_WID + 10],
      [PITCH_LEN + 10, PITCH_WID + 10],
    ]) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.65, 34, 8), towerMat)
      pole.position.set(cx, 17, cz)
      scene.add(pole)
      const head = new THREE.Mesh(new THREE.BoxGeometry(4.5, 2.0, 1.2), lampMat)
      head.position.set(cx, 34, cz)
      head.lookAt(PITCH_LEN / 2, 0, PITCH_WID / 2)
      scene.add(head)
    }

    const ballMesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.34, 16, 16),
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.25 }),
    )
    ballMesh.castShadow = true
    ballMesh.visible = false
    scene.add(ballMesh)

    const rigs = new Map<number, PlayerRig>()

    let dragging = false
    let lastX = 0
    let lastY = 0
    const onPointerDown = (e: PointerEvent) => {
      dragging = true
      lastX = e.clientX
      lastY = e.clientY
      presetRef.current = 'free'
      setCameraPreset('free')
    }
    const onPointerMove = (e: PointerEvent) => {
      if (!dragging) return
      const dx = e.clientX - lastX
      const dy = e.clientY - lastY
      lastX = e.clientX
      lastY = e.clientY
      orbitRef.current.yaw -= dx * 0.008
      orbitRef.current.pitch = Math.max(
        0.16,
        Math.min(1.38, orbitRef.current.pitch + dy * 0.007),
      )
    }
    const onPointerUp = () => {
      dragging = false
    }

    const dom = renderer.domElement
    dom.style.touchAction = 'none'
    dom.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', onPointerUp)

    const onResize = () => {
      if (!container) return
      const nw = container.clientWidth || 360
      const nh = container.clientHeight || 520
      camera.aspect = nw / nh
      camera.updateProjectionMatrix()
      renderer.setSize(nw, nh)
    }
    window.addEventListener('resize', onResize)

    const focusSmooth = new THREE.Vector3(PITCH_LEN / 2, 1.0, PITCH_WID / 2)
    const camPosSmooth = new THREE.Vector3(PITCH_LEN / 2, 24, PITCH_WID + 18)
    let animId = 0
    let lastTs = performance.now()
    let uiSyncAcc = 0

    const frames = tracking.frames || []
    const fps = Math.max(1, tracking.fps || 10)
    const attTeam = tracking.commentary?.attacking_team ?? 0
    const attRight = tracking.commentary?.attacking_right ?? true

    const renderLoop = (now: number) => {
      animId = window.requestAnimationFrame(renderLoop)
      const dt = Math.min(0.08, (now - lastTs) / 1000)
      lastTs = now

      if (playingRef.current && frames.length > 0) {
        timeRef.current += dt * speedRef.current
        if (timeRef.current > duration) {
          timeRef.current = 0
          lastSpokenIdxRef.current = -1
        }
        uiSyncAcc += dt
        if (uiSyncAcc >= 0.12) {
          uiSyncAcc = 0
          setCurrentTime(timeRef.current)
        }
      }

      if (frames.length > 0) {
        const fFloat = timeRef.current * fps
        const i0 = Math.min(frames.length - 1, Math.max(0, Math.floor(fFloat)))
        const i1 = Math.min(frames.length - 1, i0 + 1)
        const alpha = Math.max(0, Math.min(1, fFloat - i0))

        const frameA: TrackingFrame = frames[i0]
        const frameB: TrackingFrame = frames[i1]
        const nextMap = new Map<number, TrackingPlayerFrame>()
        for (const p of frameB.players) nextMap.set(p.id, p)

        const activeIds = new Set<number>()
        let sumX = 0
        let sumZ = 0
        let count = 0
        const defenderXs: number[] = []

        for (const p of frameA.players) {
          activeIds.add(p.id)
          const pNext = nextMap.get(p.id)
          const x = pNext ? p.x + (pNext.x - p.x) * alpha : p.x
          const z = pNext ? p.z + (pNext.z - p.z) * alpha : p.z

          const effectiveTeam =
            teamOvRef.current[p.id] !== undefined
              ? teamOvRef.current[p.id]
              : p.team
          const kit = effectiveTeam === 0 ? kitARef.current : kitBRef.current
          const displayLabel = namesRef.current[p.id]?.trim() || `#${p.id}`
          const isFocus = focusPlayerIdRef.current === p.id
          const styleKey = `${kit.id}|${displayLabel}|${isFocus ? 1 : 0}`

          let rig = rigs.get(p.id)
          if (!rig) {
            rig = build3DPlayer(p.id, kit, displayLabel)
            scene.add(rig.group)
            rigs.set(p.id, rig)
          } else if (rig.appliedKey !== styleKey) {
            if (rig.torsoMat.map) rig.torsoMat.map.dispose()
            rig.torsoMat.map = createJerseyTexture(kit, p.id)
            rig.torsoMat.needsUpdate = true
            rig.shortsMat.color.set(kit.shorts)
            rig.socksMat.color.set(kit.primary)
            rig.ringMat.color.set(kit.primary)
            updateBadgeTexture(rig.labelSprite, displayLabel, kit.primary, isFocus)
            rig.appliedKey = styleKey
          }

          rig.spotlightRing.visible = isFocus
          if (isFocus) {
            const pulse = 1.0 + Math.sin(now * 0.008) * 0.14
            rig.spotlightRing.scale.set(pulse, pulse, 1)
          }

          rig.group.visible = true
          rig.group.position.set(x, 0, z)

          if (effectiveTeam !== attTeam) {
            defenderXs.push(x)
          }

          const speedMag = Math.hypot(p.vx, p.vz)
          if (speedMag > 0.35) {
            const targetYaw = Math.atan2(p.vx, p.vz)
            const curYaw = rig.group.rotation.y
            let diff = targetYaw - curYaw
            while (diff > Math.PI) diff -= Math.PI * 2
            while (diff < -Math.PI) diff += Math.PI * 2
            rig.group.rotation.y = curYaw + diff * Math.min(1, dt * 10)

            const phase = now * 0.011 + p.id * 1.7
            const amp = Math.min(0.65, 0.25 + speedMag * 0.12)
            rig.leftLeg.rotation.x = Math.sin(phase) * amp
            rig.rightLeg.rotation.x = -Math.sin(phase) * amp
            rig.leftArm.rotation.x = -Math.sin(phase) * amp * 0.8
            rig.rightArm.rotation.x = Math.sin(phase) * amp * 0.8

            rig.arrow.visible = true
            const arrowScale = Math.max(0.85, Math.min(2.6, speedMag * 0.55))
            rig.arrow.scale.set(1, 1, arrowScale)
          } else {
            rig.leftLeg.rotation.x *= 0.85
            rig.rightLeg.rotation.x *= 0.85
            rig.leftArm.rotation.x *= 0.85
            rig.rightArm.rotation.x *= 0.85
            rig.arrow.visible = false
          }

          // Odak oyuncusuna kamerada biraz daha fazla agirlik ver
          const weight = isFocus ? 2.2 : 1.0
          sumX += x * weight
          sumZ += z * weight
          count += weight
        }

        for (const [id, rig] of rigs.entries()) {
          if (!activeIds.has(id)) {
            rig.group.visible = false
          }
        }

        // Savunma hattini (son savunmacinin X hizasi) 3D sahada kesikli cizgiyle goster
        if (defenderXs.length >= 2) {
          defenderXs.sort((a, b) => a - b)
          const lineX = attRight
            ? defenderXs[defenderXs.length - 1]
            : defenderXs[0]
          defLine.visible = true
          defLine.position.x = lineX
        } else {
          defLine.visible = false
        }

        if (frameA.ball) {
          const bNext = frameB.ball
          const bx = bNext ? frameA.ball.x + (bNext.x - frameA.ball.x) * alpha : frameA.ball.x
          const bz = bNext ? frameA.ball.z + (bNext.z - frameA.ball.z) * alpha : frameA.ball.z
          ballMesh.visible = true
          ballMesh.position.set(bx, 0.34, bz)
        } else {
          ballMesh.visible = false
        }

        if (count > 0) {
          const targetFocus = new THREE.Vector3(sumX / count, 1.2, sumZ / count)
          focusSmooth.lerp(targetFocus, Math.min(1, dt * 3.5))
        }
      }

      const desired = new THREE.Vector3()
      const preset = presetRef.current
      if (preset === 'pozisyon360') {
        desired.set(focusSmooth.x - 16, 13.5, focusSmooth.z + 24)
      } else if (preset === 'broadcast') {
        desired.set(focusSmooth.x, 26, PITCH_WID + 24)
      } else if (preset === 'topdown') {
        desired.set(focusSmooth.x, 58, focusSmooth.z + 6)
      } else {
        const { yaw, pitch: pAng, dist } = orbitRef.current
        desired.set(
          focusSmooth.x + Math.cos(pAng) * Math.sin(yaw) * dist,
          Math.max(3, Math.sin(pAng) * dist),
          focusSmooth.z + Math.cos(pAng) * Math.cos(yaw) * dist,
        )
      }
      camPosSmooth.lerp(desired, preset === 'free' ? 0.32 : Math.min(1, dt * 3.5))
      camera.position.copy(camPosSmooth)
      camera.lookAt(focusSmooth)

      renderer.render(scene, camera)
    }

    animId = window.requestAnimationFrame(renderLoop)

    return () => {
      window.cancelAnimationFrame(animId)
      dom.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('resize', onResize)
      pitchTex.dispose()
      renderer.dispose()
    }
  }, [tracking, duration])

  const handleSeek = (val: number) => {
    timeRef.current = val
    setCurrentTime(val)
    lastSpokenIdxRef.current = -1
  }

  const progressRatio = Math.max(0, Math.min(1, currentTime / duration))

  return (
    <div className="stadium-3d-wrap">
      <div className="stadium-3d-stage">
        <div ref={mountRef} className="stadium-3d-canvas" id="stadium-3d-canvas" />

        <div className="stadium-overlay-top">
          <span className="stadium-pill">3D STADYUM • 60 FPS</span>
          <button
            type="button"
            className={`voice-toggle-btn${voiceEnabled ? ' is-on' : ''}`}
            onClick={() => {
              const next = !voiceEnabled
              setVoiceEnabled(next)
              if (next) lastSpokenIdxRef.current = -1
            }}
          >
            {voiceEnabled ? '🔊 Sesli Anlatım Açık' : '🔇 Sesli Anlatım'}
          </button>
        </div>

        {/* Canli Pozisyon 360 Alt Yazi + 6 Segmentli Sari Ilerleme Cubugu */}
        <div className="stadium-subtitle-stack">
          <div className="stadium-subtitle-card">
            <span className="stadium-callout-tag">
              {activeBeat?.tag || 'POZİSYON'}
            </span>
            <p className="stadium-subtitle-text">{activeSubtitle}</p>
          </div>
          <div className="segment-progress-bar" aria-hidden="true">
            {Array.from({ length: 6 }).map((_, idx) => {
              const segFill = Math.max(
                0,
                Math.min(1, progressRatio * 6 - idx),
              )
              return (
                <div className="segment-track" key={idx}>
                  <div
                    className="segment-fill"
                    style={{ width: `${segFill * 100}%` }}
                  />
                </div>
              )
            })}
          </div>
        </div>
      </div>

      {/* Kamera Açıları */}
      <div className="camera-bar" role="group" aria-label="3D Kamera Açıları">
        {(
          [
            ['pozisyon360', 'Pozisyon 360'],
            ['broadcast', 'TV Yayını'],
            ['topdown', 'Kuşbakışı'],
            ['free', 'Serbest 360°'],
          ] as [CameraPreset, string][]
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            className={`segment-btn${cameraPreset === key ? ' is-active' : ''}`}
            onClick={() => setCameraPreset(key)}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Oynatma ve Zaman Çubuğu */}
      <div className="playback-bar">
        <button
          type="button"
          className="btn-secondary playback-play-btn"
          onClick={() => setIsPlaying((p) => !p)}
        >
          {isPlaying ? 'Duraklat' : 'Oynat'}
        </button>

        <input
          type="range"
          min={0}
          max={duration}
          step={0.05}
          value={Math.min(duration, currentTime)}
          onChange={(e) => handleSeek(parseFloat(e.target.value))}
          className="range-slider playback-slider"
          aria-label="3D sahne zamanı"
        />

        <button
          type="button"
          className="btn-secondary playback-speed-btn"
          onClick={() =>
            setSpeed((s) => (s === 1 ? 0.5 : s === 0.5 ? 1.5 : 1))
          }
        >
          {speed}×
        </button>
      </div>

      {/* Pozisyon 360 Stüdyo: Gerçek Formalar, Oyuncu İsimleri ve Anlatım Düzenleyici */}
      <div className="studio-box">
        <div className="options-collapse-head">
          <div>
            <div className="studio-heading">Formalar, Oyuncu İsimleri ve Anlatım</div>
            <div className="panel-hint">
              Değişiklikler 3D sahneye ve Türkçe anlatıma anında yansır
            </div>
          </div>
          <button
            type="button"
            className="server-toggle-btn"
            onClick={() => setShowStudio((s) => !s)}
          >
            {showStudio ? 'Gizle' : 'Düzenle'}
          </button>
        </div>

        {showStudio && (
          <div className="studio-body">
            {/* Takım A Forma & İsim */}
            <div className="kit-section">
              <div className="kit-header-row">
                <span className="kit-label">Takım A</span>
                <input
                  type="text"
                  value={teamAName}
                  maxLength={24}
                  placeholder="ör. Beşiktaş"
                  onChange={(e) => setTeamAName(e.target.value)}
                  className="studio-mini-input"
                />
              </div>
              <div className="kit-chips">
                {KIT_PRESETS.map((kit) => (
                  <button
                    key={kit.id}
                    type="button"
                    className={`kit-chip${teamAKitId === kit.id ? ' is-selected' : ''}`}
                    onClick={() => setTeamAKitId(kit.id)}
                  >
                    <span
                      className="kit-swatch"
                      style={{
                        background:
                          kit.pattern === 'solid'
                            ? kit.primary
                            : `linear-gradient(90deg, ${kit.primary} 50%, ${kit.secondary} 50%)`,
                      }}
                    />
                    {kit.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Takım B Forma & İsim */}
            <div className="kit-section">
              <div className="kit-header-row">
                <span className="kit-label">Takım B</span>
                <input
                  type="text"
                  value={teamBName}
                  maxLength={24}
                  placeholder="ör. Rizespor"
                  onChange={(e) => setTeamBName(e.target.value)}
                  className="studio-mini-input"
                />
              </div>
              <div className="kit-chips">
                {KIT_PRESETS.map((kit) => (
                  <button
                    key={kit.id}
                    type="button"
                    className={`kit-chip${teamBKitId === kit.id ? ' is-selected' : ''}`}
                    onClick={() => setTeamBKitId(kit.id)}
                  >
                    <span
                      className="kit-swatch"
                      style={{
                        background:
                          kit.pattern === 'solid'
                            ? kit.primary
                            : `linear-gradient(90deg, ${kit.primary} 50%, ${kit.secondary} 50%)`,
                      }}
                    />
                    {kit.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Oyuncu İsimleri & Takım Düzeltme */}
            {keyPlayers.length > 0 && (
              <div className="kit-section">
                <div className="kit-label">
                  Oyuncu İsimleri (yazdığınız anda 3D rozet & anlatım güncellenir)
                </div>
                <div className="player-name-grid">
                  {keyPlayers.map((kp) => {
                    const effTeam =
                      teamOverrides[kp.id] !== undefined
                        ? teamOverrides[kp.id]
                        : kp.team
                    return (
                      <div className="player-edit-row" key={kp.id}>
                        <span className="player-id-tag">#{kp.id}</span>
                        <input
                          type="text"
                          maxLength={16}
                          placeholder="İsim yaz (ör. Orkun)"
                          value={playerNames[kp.id] || ''}
                          onChange={(e) =>
                            setPlayerNames((prev) => ({
                              ...prev,
                              [kp.id]: e.target.value,
                            }))
                          }
                          className="studio-mini-input"
                        />
                        <button
                          type="button"
                          className="team-flip-btn"
                          title="Takım değiştir"
                          onClick={() =>
                            setTeamOverrides((prev) => ({
                              ...prev,
                              [kp.id]: effTeam === 0 ? 1 : 0,
                            }))
                          }
                        >
                          <span
                            className="color-dot"
                            style={{
                              backgroundColor:
                                effTeam === 0
                                  ? teamAKit.primary
                                  : teamBKit.primary,
                            }}
                          />
                          {effTeam === 0 ? 'A' : 'B'}
                        </button>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}

            {/* Zaman Damgalı Anlatım Metinleri */}
            {customBeats.length > 0 && (
              <div className="kit-section">
                <div className="kit-label">Pozisyon Anlatım Metni</div>
                <div className="beats-editor">
                  {customBeats.map((beat, idx) => (
                    <div className="beat-row" key={idx}>
                      <span className="beat-time">
                        {beat.tag} ({beat.start.toFixed(0)}-{beat.end.toFixed(0)}sn)
                      </span>
                      <input
                        type="text"
                        value={resolveCommentaryText(beat.text)}
                        onChange={(e) => {
                          const val = e.target.value
                          setCustomBeats((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, text: val } : item,
                            ),
                          )
                        }}
                        className="studio-mini-input beat-input"
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {trackingDownloadUrl && (
        <a
          href={trackingDownloadUrl}
          download
          className="btn-secondary unity-json-link"
        >
          Unity / 3D Takip Verisini İndir (tracking.json)
        </a>
      )}
    </div>
  )
}
