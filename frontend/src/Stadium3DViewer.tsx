import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import type {
  CommentaryBeat,
  Point2D,
  TacticalEvent,
  TrackingFrame,
  TrackingPayload,
  TrackingPlayerFrame,
} from './types'

type CameraPreset = 'pozisyon360' | 'broadcast' | 'topdown' | 'free'
type KitPattern = 'solid' | 'stripes' | 'halves'
type PitchZone = 'penalty_left' | 'penalty_right' | 'midfield'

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

const GK_KIT: KitPreset = {
  id: 'gk-orange',
  label: 'Kaleci',
  primary: '#f97316',
  secondary: '#111827',
  shorts: '#111827',
  pattern: 'solid',
}

const REF_KIT: KitPreset = {
  id: 'ref-yellow',
  label: 'Hakem',
  primary: '#eab308',
  secondary: '#111827',
  shorts: '#111827',
  pattern: 'solid',
}

const EVENT_TYPE_LABEL: Record<TacticalEvent['type'], string> = {
  pass: 'Pas Oku',
  run: 'Koşu Oku',
  shot: 'Şut Oku',
  zone: 'Tehlike Bölgesi',
}

const ZONE_LABELS: Record<PitchZone, string> = {
  penalty_left: 'Sol Ceza Sahası',
  penalty_right: 'Sağ Ceza Sahası',
  midfield: 'Orta Saha',
}

interface Stadium3DViewerProps {
  tracking: TrackingPayload
  trackingDownloadUrl?: string | null
  initialTeamAName?: string
  initialTeamBName?: string
  initialTeamAKitId?: string
  initialTeamBKitId?: string
  initialPlayerNames?: Record<number, string>
  initialTeamOverrides?: Record<number, number>
  compactStudio?: boolean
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

interface DynamicEventVisual {
  event: TacticalEvent
  group: THREE.Group
  curve?: THREE.CatmullRomCurve3
  tube?: THREE.Mesh
  shadowTube?: THREE.Mesh
  head?: THREE.Mesh
  zoneFill?: THREE.Mesh
  zoneRing?: THREE.LineLoop
  totalIndices?: number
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

  ctx.strokeStyle = 'rgba(244, 249, 245, 0.94)'
  ctx.fillStyle = 'rgba(244, 249, 245, 0.94)'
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
    ctx.fillStyle = kit.secondary
    ctx.fillRect(0, 0, c.width, 12)
  }

  const numStr = kit.id === 'gk-orange' ? '1' : kit.id === 'ref-yellow' ? 'H' : String(trackId % 100)
  const isLight =
    kit.primary.toLowerCase() === '#f8fafc' ||
    kit.primary.toLowerCase() === '#facc15' ||
    kit.primary.toLowerCase() === '#eab308'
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
  ctx.fillStyle = highlighted ? 'rgba(20, 28, 38, 0.96)' : 'rgba(13, 19, 27, 0.88)'
  ctx.strokeStyle = highlighted ? '#facc15' : 'rgba(255, 255, 255, 0.30)'
  ctx.lineWidth = highlighted ? 4 : 2.5

  ctx.beginPath()
  ctx.roundRect(x0, y0, pillW, pillH, pillH / 2)
  ctx.fill()
  ctx.stroke()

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
    roughness: 0.3,
    metalness: 0.25,
  })
  const netMat = new THREE.MeshBasicMaterial({
    color: 0xf1f5f9,
    wireframe: true,
    transparent: true,
    opacity: 0.34,
  })

  const goalW = 7.32
  const goalH = 2.44
  const depth = 2.35

  const postGeo = new THREE.CylinderGeometry(0.09, 0.09, goalH, 10)
  const leftPost = new THREE.Mesh(postGeo, postMat)
  leftPost.position.set(0, goalH / 2, -goalW / 2)
  leftPost.castShadow = true
  group.add(leftPost)

  const rightPost = new THREE.Mesh(postGeo, postMat)
  rightPost.position.set(0, goalH / 2, goalW / 2)
  rightPost.castShadow = true
  group.add(rightPost)

  const crossbarGeo = new THREE.CylinderGeometry(0.09, 0.09, goalW, 10)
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

  const sideGeo = new THREE.PlaneGeometry(depth, goalH, 4, 5)
  const sideA = new THREE.Mesh(sideGeo, netMat)
  sideA.position.set(-facingDir * (depth / 2), goalH / 2, -goalW / 2)
  group.add(sideA)
  const sideB = new THREE.Mesh(sideGeo, netMat)
  sideB.position.set(-facingDir * (depth / 2), goalH / 2, goalW / 2)
  group.add(sideB)

  group.position.set(xPos, 0, PITCH_WID / 2)
  return group
}

function build3DPlayer(trackId: number, kit: KitPreset, label: string): PlayerRig {
  const group = new THREE.Group()

  const kitTex = createJerseyTexture(kit, trackId)
  const torsoMat = new THREE.MeshStandardMaterial({ map: kitTex, roughness: 0.5 })
  const shortsMat = new THREE.MeshStandardMaterial({ color: kit.shorts, roughness: 0.6 })
  const socksMat = new THREE.MeshStandardMaterial({ color: kit.primary, roughness: 0.7 })
  const skinMat = new THREE.MeshStandardMaterial({ color: 0xe6b89c, roughness: 0.65 })
  const hairMat = new THREE.MeshStandardMaterial({ color: 0x1e1b18, roughness: 0.8 })
  const bootMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.4 })

  const ringGeo = new THREE.RingGeometry(0.62, 0.84, 28)
  ringGeo.rotateX(-Math.PI / 2)
  const ringMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(kit.primary),
    transparent: true,
    opacity: 0.86,
    side: THREE.DoubleSide,
  })
  const ring = new THREE.Mesh(ringGeo, ringMat)
  ring.position.y = 0.04
  group.add(ring)

  const spotGeo = new THREE.RingGeometry(0.95, 1.42, 36)
  spotGeo.rotateX(-Math.PI / 2)
  const spotMat = new THREE.MeshBasicMaterial({
    color: 0xfacc15,
    transparent: true,
    opacity: 0.94,
    side: THREE.DoubleSide,
  })
  const spotlightRing = new THREE.Mesh(spotGeo, spotMat)
  spotlightRing.position.y = 0.06
  spotlightRing.visible = false
  group.add(spotlightRing)

  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.33, 0.27, 0.74, 14), torsoMat)
  torso.position.y = 1.24
  torso.castShadow = true
  group.add(torso)

  const shorts = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.3, 0.32, 12), shortsMat)
  shorts.position.y = 0.78
  shorts.castShadow = true
  group.add(shorts)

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

  const makeArm = (xOff: number) => {
    const pivot = new THREE.Group()
    pivot.position.set(xOff, 1.52, 0)
    const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.088, 0.078, 0.26, 8), torsoMat)
    sleeve.position.y = -0.13
    pivot.add(sleeve)
    const forearm = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.055, 0.34, 8), skinMat)
    forearm.position.y = -0.4
    pivot.add(forearm)
    return pivot
  }

  const leftArm = makeArm(-0.39)
  const rightArm = makeArm(0.39)
  group.add(leftArm, rightArm)

  const arrow = new THREE.Group()
  const arrowMat = new THREE.MeshBasicMaterial({ color: 0xfacc15, side: THREE.DoubleSide })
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
  labelSprite.scale.set(4.1, 0.96, 1)
  labelSprite.position.set(0, 2.74, 0)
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
  if (lum > 0.72) return KIT_PRESETS[0]
  if (c.r > 0.65 && c.g < 0.35 && c.b < 0.35) return KIT_PRESETS[6]
  if (c.b > 0.55 && c.r < 0.4) return KIT_PRESETS[7]
  return KIT_PRESETS.find((k) => k.id === fallbackId) || KIT_PRESETS[7]
}

function findPlayerPosAt(
  frames: TrackingFrame[],
  playerId: number | null | undefined,
  targetTime: number,
): Point2D | null {
  if (playerId === null || playerId === undefined || !frames.length) return null
  let bestFrame = frames[0]
  let bestDt = Math.abs(frames[0].t - targetTime)
  for (const fr of frames) {
    const dt = Math.abs(fr.t - targetTime)
    if (dt < bestDt) {
      bestDt = dt
      bestFrame = fr
    }
  }
  const found = bestFrame.players.find((p) => p.id === playerId)
  return found ? { x: found.x, z: found.z } : null
}

function buildDynamicEventVisual(ev: TacticalEvent): DynamicEventVisual | null {
  const group = new THREE.Group()

  if (ev.type === 'zone' && ev.x !== undefined && ev.z !== undefined) {
    const rx = Math.max(2.0, ev.rx ?? 5.5)
    const rz = Math.max(2.0, ev.rz ?? 4.0)
    const fillGeo = new THREE.CircleGeometry(1, 36)
    fillGeo.rotateX(-Math.PI / 2)
    fillGeo.scale(rx, 1, rz)
    const fillMat = new THREE.MeshBasicMaterial({
      color: 0xfacc15,
      transparent: true,
      opacity: 0.22,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
    const zoneFill = new THREE.Mesh(fillGeo, fillMat)
    zoneFill.position.set(ev.x, 0.09, ev.z)
    group.add(zoneFill)

    const ringPts: THREE.Vector3[] = []
    for (let i = 0; i < 40; i++) {
      const a = (i / 40) * Math.PI * 2
      ringPts.push(new THREE.Vector3(Math.cos(a) * rx, 0.12, Math.sin(a) * rz))
    }
    const ringGeo = new THREE.BufferGeometry().setFromPoints(ringPts)
    const ringMat = new THREE.LineBasicMaterial({
      color: 0xfef08a,
      transparent: true,
      opacity: 0.85,
    })
    const zoneRing = new THREE.LineLoop(ringGeo, ringMat)
    zoneRing.position.set(ev.x, 0, ev.z)
    group.add(zoneRing)
    return { event: ev, group, zoneFill, zoneRing }
  }

  let pts3: THREE.Vector3[] = []
  if (ev.type === 'run' && ev.points && ev.points.length >= 2) {
    pts3 = ev.points.map((pt) => new THREE.Vector3(pt.x, 0.18, pt.z))
  } else if ((ev.type === 'pass' || ev.type === 'shot') && ev.from && ev.to) {
    const start = new THREE.Vector3(ev.from.x, 0.28, ev.from.z)
    const end = new THREE.Vector3(
      ev.to.x,
      ev.type === 'shot' ? 1.15 : 0.28,
      ev.to.z,
    )
    const mid = start.clone().lerp(end, 0.5)
    const dist = start.distanceTo(end)
    mid.y = ev.type === 'shot' ? Math.min(2.1, 0.8 + dist * 0.05) : Math.min(1.8, 0.4 + dist * 0.06)
    pts3 = [start, mid, end]
  } else {
    return null
  }

  const curve = new THREE.CatmullRomCurve3(pts3)
  const tubularSegs = 40
  const radialSegs = 8
  const radius = ev.type === 'shot' ? 0.22 : ev.type === 'pass' ? 0.19 : 0.15
  const colorHex = ev.type === 'shot' ? 0xf97316 : ev.type === 'pass' ? 0xfacc15 : 0x38bdf8

  const tubeGeo = new THREE.TubeGeometry(curve, tubularSegs, radius, radialSegs, false)
  const tubeMat = new THREE.MeshBasicMaterial({
    color: colorHex,
    transparent: true,
    opacity: 0.94,
  })
  const tube = new THREE.Mesh(tubeGeo, tubeMat)
  tube.renderOrder = 4
  group.add(tube)

  // Zemin golgesi (okun havada ucuyormus gibi net derinlik verir)
  const groundPts = pts3.map((p) => new THREE.Vector3(p.x, 0.07, p.z))
  const groundCurve = new THREE.CatmullRomCurve3(groundPts)
  const shadowGeo = new THREE.TubeGeometry(groundCurve, tubularSegs, radius * 0.9, 6, false)
  const shadowMat = new THREE.MeshBasicMaterial({
    color: 0x0b1116,
    transparent: true,
    opacity: 0.32,
  })
  const shadowTube = new THREE.Mesh(shadowGeo, shadowMat)
  group.add(shadowTube)

  const headGeo = new THREE.ConeGeometry(radius * 2.75, radius * 5.8, 12)
  headGeo.rotateX(Math.PI / 2)
  const headMat = new THREE.MeshBasicMaterial({
    color: ev.type === 'shot' ? 0xfef08a : colorHex,
  })
  const head = new THREE.Mesh(headGeo, headMat)
  head.renderOrder = 5
  group.add(head)

  const totalIndices = tubeGeo.index ? tubeGeo.index.count : tubeGeo.attributes.position.count
  return { event: ev, group, curve, tube, shadowTube, head, totalIndices }
}

function disposeEventVisual(v: DynamicEventVisual): void {
  v.group.traverse((obj) => {
    if (obj instanceof THREE.Mesh || obj instanceof THREE.Line || obj instanceof THREE.LineLoop) {
      obj.geometry.dispose()
      if (Array.isArray(obj.material)) {
        obj.material.forEach((m) => m.dispose())
      } else {
        obj.material.dispose()
      }
    }
  })
}

export default function Stadium3DViewer({
  tracking,
  trackingDownloadUrl,
  initialTeamAName,
  initialTeamBName,
  initialTeamAKitId,
  initialTeamBKitId,
  initialPlayerNames,
  initialTeamOverrides,
  compactStudio = false,
}: Stadium3DViewerProps) {
  const mountRef = useRef<HTMLDivElement | null>(null)
  const canvasElRef = useRef<HTMLCanvasElement | null>(null)
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>('pozisyon360')
  const [isPlaying, setIsPlaying] = useState(true)
  const [speed, setSpeed] = useState(1)
  const [currentTime, setCurrentTime] = useState(0)
  const [voiceEnabled, setVoiceEnabled] = useState(false)
  const [showStudio, setShowStudio] = useState(!compactStudio)
  const [isRecording, setIsRecording] = useState(false)
  const [recordMsg, setRecordMsg] = useState<string | null>(null)
  const recorderRef = useRef<MediaRecorder | null>(null)

  const initialZone: PitchZone =
    tracking.pitch_zone || tracking.commentary?.pitch_zone || 'midfield'
  const [pitchZone, setPitchZone] = useState<PitchZone>(initialZone)

  const [teamAName, setTeamAName] = useState(
    initialTeamAName || tracking.teams?.['0']?.name || 'Takım A',
  )
  const [teamBName, setTeamBName] = useState(
    initialTeamBName || tracking.teams?.['1']?.name || 'Takım B',
  )
  const [teamAKitId, setTeamAKitId] = useState<string>(
    () =>
      initialTeamAKitId ||
      tracking.teams?.['0']?.kit_id ||
      guessKitFromHex(tracking.teams?.['0']?.color, 'white').id,
  )
  const [teamBKitId, setTeamBKitId] = useState<string>(() => {
    if (initialTeamBKitId) return initialTeamBKitId
    if (tracking.teams?.['1']?.kit_id) return tracking.teams['1'].kit_id
    const aId = guessKitFromHex(tracking.teams?.['0']?.color, 'white').id
    const bGuess = guessKitFromHex(tracking.teams?.['1']?.color, 'rize').id
    return bGuess === aId ? 'blue' : bGuess
  })

  const [playerNames, setPlayerNames] = useState<Record<number, string>>(() => {
    if (initialPlayerNames) return { ...initialPlayerNames }
    const out: Record<number, string> = {}
    if (tracking.player_meta) {
      for (const [k, v] of Object.entries(tracking.player_meta)) {
        out[Number(k)] = v.name
      }
    }
    return out
  })
  const [teamOverrides, setTeamOverrides] = useState<Record<number, number>>(
    () => (initialTeamOverrides ? { ...initialTeamOverrides } : {}),
  )
  const [customBeats, setCustomBeats] = useState<CommentaryBeat[]>(
    () => tracking.commentary?.beats || [],
  )
  const [tacticalEvents, setTacticalEvents] = useState<TacticalEvent[]>(
    () => tracking.events || tracking.commentary?.events || [],
  )

  // Yeni cizim ekleme formu (iPhone'dan 2 dokunusla pas/kosu/sut/bolge oku ciz!)
  const [drawType, setDrawType] = useState<TacticalEvent['type']>('pass')
  const [drawFromId, setDrawFromId] = useState<string>('')
  const [drawToId, setDrawToId] = useState<string>('goal')
  const [drawNote, setDrawNote] = useState<string>('')

  useEffect(() => {
    setCustomBeats(tracking.commentary?.beats || [])
    setTacticalEvents(tracking.events || tracking.commentary?.events || [])
    setPitchZone(tracking.pitch_zone || tracking.commentary?.pitch_zone || 'midfield')
  }, [tracking])

  useEffect(() => {
    if (initialPlayerNames) setPlayerNames({ ...initialPlayerNames })
  }, [initialPlayerNames])

  useEffect(() => {
    if (initialTeamOverrides) setTeamOverrides({ ...initialTeamOverrides })
  }, [initialTeamOverrides])

  useEffect(() => {
    if (initialTeamAKitId) setTeamAKitId(initialTeamAKitId)
  }, [initialTeamAKitId])

  useEffect(() => {
    if (initialTeamBKitId) setTeamBKitId(initialTeamBKitId)
  }, [initialTeamBKitId])

  useEffect(() => {
    if (initialTeamAName) setTeamAName(initialTeamAName)
  }, [initialTeamAName])

  useEffect(() => {
    if (initialTeamBName) setTeamBName(initialTeamBName)
  }, [initialTeamBName])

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
      return tracking.commentary.key_players.slice(0, 10)
    }
    const counts = new Map<number, { id: number; team: number; frames: number; max_speed: number }>()
    for (const fr of tracking.frames) {
      for (const p of fr.players) {
        if (p.team === 3) continue
        const cur = counts.get(p.id) || { id: p.id, team: p.team, frames: 0, max_speed: 0 }
        cur.frames += 1
        cur.max_speed = Math.max(cur.max_speed, Math.hypot(p.vx, p.vz))
        counts.set(p.id, cur)
      }
    }
    return Array.from(counts.values())
      .sort((a, b) => b.frames - a.frames)
      .slice(0, 10)
  }, [tracking])

  useEffect(() => {
    if (keyPlayers.length >= 1 && !drawFromId) {
      setDrawFromId(String(keyPlayers[0].id))
    }
  }, [keyPlayers, drawFromId])

  const playerLabel = (id: number | null | undefined) => {
    if (id === null || id === undefined) return 'Oyuncu'
    return playerNames[id]?.trim() || `#${id}`
  }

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

  // Ucretsiz Turkce sesli anlatim (Web Speech API)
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

  const duration = Math.max(0.5, tracking.duration_sec || 1)

  const handleAddDrawing = () => {
    const fromNum = Number(drawFromId)
    const startT = Math.max(0, Math.min(duration - 0.5, currentTime))
    const endT = Math.min(duration, startT + 2.8)
    const fromPos =
      findPlayerPosAt(tracking.frames, Number.isFinite(fromNum) ? fromNum : null, startT) || {
        x: pitchZone === 'penalty_left' ? 18 : pitchZone === 'penalty_right' ? 87 : 52,
        z: 34,
      }
    const goalTarget: Point2D = {
      x: pitchZone === 'penalty_right' ? 104.4 : 0.6,
      z: 34,
    }

    let newEv: TacticalEvent
    if (drawType === 'zone') {
      newEv = {
        id: `user-zone-${Date.now()}`,
        type: 'zone',
        start: Number(startT.toFixed(2)),
        end: Number(endT.toFixed(2)),
        x: fromPos.x,
        z: fromPos.z,
        rx: 5.5,
        rz: 4.0,
        label: drawNote.trim() || 'Boşluk Alanı',
        auto: false,
      }
    } else if (drawType === 'run') {
      const targetPos =
        drawToId === 'goal'
          ? goalTarget
          : findPlayerPosAt(tracking.frames, Number(drawToId), endT) || {
              x: pitchZone === 'penalty_left' ? Math.max(4, fromPos.x - 10) : Math.min(101, fromPos.x + 10),
              z: fromPos.z,
            }
      const midPos = {
        x: (fromPos.x + targetPos.x) * 0.5,
        z: (fromPos.z + targetPos.z) * 0.5 + 1.8,
      }
      newEv = {
        id: `user-run-${Date.now()}`,
        type: 'run',
        start: Number(startT.toFixed(2)),
        end: Number(endT.toFixed(2)),
        player_id: Number.isFinite(fromNum) ? fromNum : null,
        points: [fromPos, midPos, targetPos],
        label: drawNote.trim() || 'Koşu Yolu',
        auto: false,
      }
    } else if (drawType === 'shot') {
      newEv = {
        id: `user-shot-${Date.now()}`,
        type: 'shot',
        start: Number(startT.toFixed(2)),
        end: Number(endT.toFixed(2)),
        from_id: Number.isFinite(fromNum) ? fromNum : null,
        from: fromPos,
        to: goalTarget,
        label: drawNote.trim() || 'Şut',
        auto: false,
      }
    } else {
      const toNum = Number(drawToId)
      const toPos =
        drawToId === 'goal' || !Number.isFinite(toNum)
          ? goalTarget
          : findPlayerPosAt(tracking.frames, toNum, startT + 1.2) || {
              x: Math.max(3, fromPos.x - 9),
              z: fromPos.z + 4,
            }
      newEv = {
        id: `user-pass-${Date.now()}`,
        type: 'pass',
        start: Number(startT.toFixed(2)),
        end: Number(endT.toFixed(2)),
        from_id: Number.isFinite(fromNum) ? fromNum : null,
        to_id: drawToId === 'goal' || !Number.isFinite(toNum) ? null : toNum,
        from: fromPos,
        to: toPos,
        label: drawNote.trim() || 'Ara Pas',
        auto: false,
      }
    }

    setTacticalEvents((prev) => [...prev, newEv])
    setDrawNote('')
  }

  // Three.js canli referanslari
  const presetRef = useRef<CameraPreset>(cameraPreset)
  const zoneRef = useRef<PitchZone>(pitchZone)
  const playingRef = useRef<boolean>(isPlaying)
  const speedRef = useRef<number>(speed)
  const timeRef = useRef<number>(0)
  const orbitRef = useRef({ yaw: -0.45, pitch: 0.48, dist: 34 })
  const kitARef = useRef<KitPreset>(teamAKit)
  const kitBRef = useRef<KitPreset>(teamBKit)
  const namesRef = useRef<Record<number, string>>(playerNames)
  const teamOvRef = useRef<Record<number, number>>(teamOverrides)
  const focusIdsRef = useRef<number[]>(
    activeBeat?.focus_ids || (activeBeat?.focus_player_id != null ? [activeBeat.focus_player_id] : []),
  )
  const eventsRef = useRef<TacticalEvent[]>(tacticalEvents)
  const rebuildEventsFnRef = useRef<(() => void) | null>(null)

  useEffect(() => { presetRef.current = cameraPreset }, [cameraPreset])
  useEffect(() => { zoneRef.current = pitchZone }, [pitchZone])
  useEffect(() => { playingRef.current = isPlaying }, [isPlaying])
  useEffect(() => { speedRef.current = speed }, [speed])
  useEffect(() => { kitARef.current = teamAKit }, [teamAKit])
  useEffect(() => { kitBRef.current = teamBKit }, [teamBKit])
  useEffect(() => { namesRef.current = playerNames }, [playerNames])
  useEffect(() => { teamOvRef.current = teamOverrides }, [teamOverrides])
  useEffect(() => {
    focusIdsRef.current =
      activeBeat?.focus_ids?.length
        ? activeBeat.focus_ids
        : activeBeat?.focus_player_id != null
          ? [activeBeat.focus_player_id]
          : []
  }, [activeBeat])
  useEffect(() => {
    eventsRef.current = tacticalEvents
    rebuildEventsFnRef.current?.()
  }, [tacticalEvents])

  useEffect(() => {
    const container = mountRef.current
    if (!container) return

    const scene = new THREE.Scene()
    scene.background = new THREE.Color('#09111b')
    scene.fog = new THREE.FogExp2('#09111b', 0.0048)

    const width = container.clientWidth || 360
    const height = container.clientHeight || 440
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
    canvasElRef.current = renderer.domElement

    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x164e24, 0.95)
    scene.add(hemi)

    const sun = new THREE.DirectionalLight(0xfffbeb, 1.45)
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

    const leftGoal = buildGoal(0.3, 1)
    const rightGoal = buildGoal(PITCH_LEN - 0.3, -1)
    scene.add(leftGoal)
    scene.add(rightGoal)

    // Savunma hatti kesikli mavi cizgi
    const defLineGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0.12, 8),
      new THREE.Vector3(0, 0.12, PITCH_WID - 8),
    ])
    const defLineMat = new THREE.LineDashedMaterial({
      color: 0x38bdf8,
      dashSize: 1.6,
      gapSize: 1.1,
      transparent: true,
      opacity: 0.72,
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

    // Canli 3D Futbol Topu + Parlak Zemin Halkasi
    const ballGroup = new THREE.Group()
    const ballMesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.38, 16, 16),
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.2,
        emissive: 0x334155,
        emissiveIntensity: 0.25,
      }),
    )
    ballMesh.castShadow = true
    ballGroup.add(ballMesh)
    const ballHaloGeo = new THREE.RingGeometry(0.46, 0.72, 24)
    ballHaloGeo.rotateX(-Math.PI / 2)
    const ballHalo = new THREE.Mesh(
      ballHaloGeo,
      new THREE.MeshBasicMaterial({
        color: 0xfef08a,
        transparent: true,
        opacity: 0.78,
        side: THREE.DoubleSide,
      }),
    )
    ballHalo.position.y = -0.32
    ballGroup.add(ballHalo)
    ballGroup.visible = false
    scene.add(ballGroup)

    // Dinamik 3D taktik cizim katmani (pas, kosu, sut, bolge)
    const eventsLayer = new THREE.Group()
    scene.add(eventsLayer)
    let eventVisuals: DynamicEventVisual[] = []

    const rebuildEventVisuals = () => {
      for (const v of eventVisuals) {
        eventsLayer.remove(v.group)
        disposeEventVisual(v)
      }
      eventVisuals = []
      for (const ev of eventsRef.current) {
        const vis = buildDynamicEventVisual(ev)
        if (vis) {
          eventsLayer.add(vis.group)
          eventVisuals.push(vis)
        }
      }
    }
    rebuildEventsFnRef.current = rebuildEventVisuals
    rebuildEventVisuals()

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
      orbitRef.current.pitch = Math.max(0.16, Math.min(1.38, orbitRef.current.pitch + dy * 0.007))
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
      const nh = container.clientHeight || 440
      camera.aspect = nw / nh
      camera.updateProjectionMatrix()
      renderer.setSize(nw, nh)
    }
    window.addEventListener('resize', onResize)

    const initZone = zoneRef.current
    const startFocus =
      initZone === 'penalty_left'
        ? new THREE.Vector3(12.5, 1.4, PITCH_WID / 2)
        : initZone === 'penalty_right'
          ? new THREE.Vector3(PITCH_LEN - 12.5, 1.4, PITCH_WID / 2)
          : new THREE.Vector3(PITCH_LEN / 2, 1.0, PITCH_WID / 2)
    const startCam =
      initZone === 'penalty_left'
        ? new THREE.Vector3(24, 15.5, PITCH_WID / 2 + 27)
        : initZone === 'penalty_right'
          ? new THREE.Vector3(PITCH_LEN - 24, 15.5, PITCH_WID / 2 + 27)
          : new THREE.Vector3(PITCH_LEN / 2, 24, PITCH_WID + 18)

    const focusSmooth = startFocus.clone()
    const camPosSmooth = startCam.clone()
    let animId = 0
    let lastTs = performance.now()
    let uiSyncAcc = 0

    const frames = tracking.frames || []
    const fps = Math.max(1, tracking.fps || 10)
    const attTeam = tracking.commentary?.attacking_team ?? 0
    const attRight = tracking.commentary?.attacking_right ?? (initZone === 'penalty_right')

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

      const tNow = timeRef.current
      let realBallPos: THREE.Vector3 | null = null

      if (frames.length > 0) {
        const fFloat = tNow * fps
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
            teamOvRef.current[p.id] !== undefined ? teamOvRef.current[p.id] : p.team
          const kit =
            effectiveTeam === 2
              ? GK_KIT
              : effectiveTeam === 3
                ? REF_KIT
                : effectiveTeam === 0
                  ? kitARef.current
                  : kitBRef.current

          const displayLabel =
            namesRef.current[p.id]?.trim() ||
            (effectiveTeam === 2 ? 'Kaleci' : effectiveTeam === 3 ? 'Hakem' : `#${p.id}`)
          const jerseyNum = tracking.player_meta?.[String(p.id)]?.number ?? p.id
          const isFocus = focusIdsRef.current.includes(p.id)
          const styleKey = `${kit.id}|${displayLabel}|${jerseyNum}|${isFocus ? 1 : 0}`

          let rig = rigs.get(p.id)
          if (!rig) {
            rig = build3DPlayer(jerseyNum, kit, displayLabel)
            scene.add(rig.group)
            rigs.set(p.id, rig)
          } else if (rig.appliedKey !== styleKey) {
            if (rig.torsoMat.map) rig.torsoMat.map.dispose()
            rig.torsoMat.map = createJerseyTexture(kit, jerseyNum)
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
          rig.labelSprite.visible = effectiveTeam !== 3

          if (effectiveTeam !== attTeam && effectiveTeam < 2) {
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

            rig.arrow.visible = effectiveTeam < 2
            const arrowScale = Math.max(0.85, Math.min(2.4, speedMag * 0.45))
            rig.arrow.scale.set(1, 1, arrowScale)
          } else {
            rig.leftLeg.rotation.x *= 0.85
            rig.rightLeg.rotation.x *= 0.85
            rig.leftArm.rotation.x *= 0.85
            rig.rightArm.rotation.x *= 0.85
            rig.arrow.visible = false
          }

          const weight = isFocus ? 2.2 : effectiveTeam === 3 ? 0.1 : 1.0
          sumX += x * weight
          sumZ += z * weight
          count += weight
        }

        for (const [id, rig] of rigs.entries()) {
          if (!activeIds.has(id)) rig.group.visible = false
        }

        if (defenderXs.length >= 2) {
          defenderXs.sort((a, b) => a - b)
          const lineX = attRight ? defenderXs[defenderXs.length - 1] : defenderXs[0]
          defLine.visible = true
          defLine.position.x = lineX
        } else {
          defLine.visible = false
        }

        if (frameA.ball) {
          const bNext = frameB.ball
          const bx = bNext ? frameA.ball.x + (bNext.x - frameA.ball.x) * alpha : frameA.ball.x
          const bz = bNext ? frameA.ball.z + (bNext.z - frameA.ball.z) * alpha : frameA.ball.z
          realBallPos = new THREE.Vector3(bx, 0.38, bz)
        }

        if (count > 0) {
          const avgX = sumX / count
          const avgZ = sumZ / count
          const zMode = zoneRef.current
          if (zMode === 'penalty_left') {
            focusSmooth.lerp(
              new THREE.Vector3(Math.min(18, Math.max(7, avgX * 0.65 + 4.5)), 1.35, avgZ * 0.55 + PITCH_WID * 0.225),
              Math.min(1, dt * 3.5),
            )
          } else if (zMode === 'penalty_right') {
            focusSmooth.lerp(
              new THREE.Vector3(Math.max(PITCH_LEN - 18, Math.min(PITCH_LEN - 7, avgX * 0.65 + 31.5)), 1.35, avgZ * 0.55 + PITCH_WID * 0.225),
              Math.min(1, dt * 3.5),
            )
          } else {
            focusSmooth.lerp(new THREE.Vector3(avgX, 1.2, avgZ), Math.min(1, dt * 3.5))
          }
        }
      }

      // ===== CANLI 3D TAKTIK OK & BOLGE ANIMASYONU =====
      let eventBallPos: THREE.Vector3 | null = null
      for (const v of eventVisuals) {
        const ev = v.event
        const active = tNow >= ev.start - 0.15 && tNow <= ev.end + 0.6
        v.group.visible = active
        if (!active) continue

        const span = Math.max(0.4, ev.end - ev.start)
        const rawProg = Math.max(0, Math.min(1, (tNow - ev.start) / (span * 0.72)))
        const drawProg = Math.max(0.06, rawProg)
        const fadeOut = tNow > ev.end ? Math.max(0, 1 - (tNow - ev.end) / 0.6) : 1

        if (ev.type === 'zone' && v.zoneFill && v.zoneRing) {
          const pulse = 0.94 + Math.sin(now * 0.006) * 0.07
          v.zoneFill.scale.set(pulse, 1, pulse)
          v.zoneRing.scale.set(pulse, 1, pulse)
          ;(v.zoneFill.material as THREE.MeshBasicMaterial).opacity = 0.22 * fadeOut
          ;(v.zoneRing.material as THREE.LineBasicMaterial).opacity = 0.88 * fadeOut
          continue
        }

        if (v.curve && v.tube && v.head && v.totalIndices) {
          // Yumusak progressive cizim (egri boyunca ok kendiliginden uzar!)
          const drawCount = Math.floor((v.totalIndices * drawProg) / 6) * 6
          v.tube.geometry.setDrawRange(0, Math.max(6, drawCount))
          ;(v.tube.material as THREE.MeshBasicMaterial).opacity = 0.95 * fadeOut
          if (v.shadowTube) {
            v.shadowTube.geometry.setDrawRange(0, Math.max(6, drawCount))
            ;(v.shadowTube.material as THREE.MeshBasicMaterial).opacity = 0.34 * fadeOut
          }
          const pt = v.curve.getPoint(drawProg)
          const tangent = v.curve.getTangent(drawProg)
          v.head.position.copy(pt)
          v.head.lookAt(pt.clone().add(tangent))
          ;(v.head.material as THREE.MeshBasicMaterial).opacity = fadeOut

          // Top gercek karede yoksa aktif PAS / SUT oku boyunca topu ucur!
          if (!realBallPos && (ev.type === 'pass' || ev.type === 'shot') && tNow <= ev.end + 0.1) {
            eventBallPos = pt.clone()
          }
        }
      }

      if (realBallPos) {
        ballGroup.visible = true
        ballGroup.position.copy(realBallPos)
        ballHalo.position.y = 0.08 - realBallPos.y
      } else if (eventBallPos) {
        ballGroup.visible = true
        ballGroup.position.copy(eventBallPos)
        ballHalo.position.y = 0.08 - eventBallPos.y
      } else {
        ballGroup.visible = false
      }

      // ===== BOLGEYE UYGUN 3D KAMERA ACILARI =====
      const desired = new THREE.Vector3()
      const preset = presetRef.current
      const zMode = zoneRef.current
      if (preset === 'pozisyon360') {
        if (zMode === 'penalty_left') {
          // Sol ceza sahasini ve kaleyi sinematik yayin acisiyla tam kadraja al!
          desired.set(27, 14.5, PITCH_WID / 2 + 25)
        } else if (zMode === 'penalty_right') {
          desired.set(PITCH_LEN - 27, 14.5, PITCH_WID / 2 + 25)
        } else {
          desired.set(focusSmooth.x - 16, 13.5, focusSmooth.z + 24)
        }
      } else if (preset === 'broadcast') {
        if (zMode === 'penalty_left') {
          desired.set(14, 17, PITCH_WID + 14)
        } else if (zMode === 'penalty_right') {
          desired.set(PITCH_LEN - 14, 17, PITCH_WID + 14)
        } else {
          desired.set(focusSmooth.x, 26, PITCH_WID + 24)
        }
      } else if (preset === 'topdown') {
        desired.set(focusSmooth.x, zMode === 'midfield' ? 58 : 42, focusSmooth.z + 4)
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

      // Gol ani: kale aginda yumusak titreme / dalgalanma
      const gt = tracking.goal_time
      if (gt !== null && gt !== undefined && tNow >= gt && tNow <= gt + 1.4) {
        const decay = 1 - (tNow - gt) / 1.4
        const shake = Math.sin((tNow - gt) * 42) * 0.14 * decay
        const targetGoal = zMode === 'penalty_right' ? rightGoal : leftGoal
        targetGoal.position.x = (zMode === 'penalty_right' ? PITCH_LEN - 0.3 : 0.3) + shake
      } else {
        leftGoal.position.x = 0.3
        rightGoal.position.x = PITCH_LEN - 0.3
      }

      renderer.render(scene, camera)
    }

    animId = window.requestAnimationFrame(renderLoop)

    return () => {
      window.cancelAnimationFrame(animId)
      rebuildEventsFnRef.current = null
      dom.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('resize', onResize)
      for (const v of eventVisuals) disposeEventVisual(v)
      pitchTex.dispose()
      renderer.dispose()
    }
  }, [tracking, duration])

  const handleSeek = (val: number) => {
    timeRef.current = val
    setCurrentTime(val)
    lastSpokenIdxRef.current = -1
  }

  const handleRecordVideo = () => {
    const canvas = canvasElRef.current
    if (!canvas) return
    if (isRecording && recorderRef.current) {
      recorderRef.current.stop()
      return
    }
    if (typeof MediaRecorder === 'undefined' || !canvas.captureStream) {
      setRecordMsg('Bu tarayıcı doğrudan video kaydını desteklemiyor; ekran kaydı kullanabilirsin.')
      return
    }
    const stream = canvas.captureStream(30)
    const mimeType = MediaRecorder.isTypeSupported('video/mp4')
      ? 'video/mp4'
      : MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
        ? 'video/webm;codecs=vp9'
        : 'video/webm'
    const recorder = new MediaRecorder(stream, { mimeType })
    const chunks: BlobPart[] = []
    recorder.ondataavailable = (ev) => {
      if (ev.data.size > 0) chunks.push(ev.data)
    }
    recorder.onstop = () => {
      setIsRecording(false)
      const blob = new Blob(chunks, { type: mimeType })
      const ext = mimeType.includes('mp4') ? 'mp4' : 'webm'
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `pozisyon360-3d.${ext}`
      document.body.appendChild(a)
      a.click()
      a.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1500)
      setRecordMsg(`3D video (${ext.toUpperCase()}) indirildi.`)
      window.setTimeout(() => setRecordMsg(null), 3000)
    }
    recorderRef.current = recorder
    timeRef.current = 0
    setCurrentTime(0)
    setIsPlaying(true)
    setIsRecording(true)
    setRecordMsg('Kayıt alınıyor...')
    recorder.start()
    window.setTimeout(() => {
      if (recorder.state === 'recording') recorder.stop()
    }, Math.min(20000, Math.round(duration * 1000) + 350))
  }

  const progressRatio = Math.max(0, Math.min(1, currentTime / duration))
  const isGoalFlash =
    tracking.goal_time !== null &&
    tracking.goal_time !== undefined &&
    currentTime >= tracking.goal_time &&
    currentTime <= duration

  return (
    <div className="stadium-3d-wrap">
      <div className="stadium-3d-stage">
        <div ref={mountRef} className="stadium-3d-canvas" id="stadium-3d-canvas" />

        {isGoalFlash && (
          <div className="goal-banner" aria-live="polite">
            GOL!
          </div>
        )}

        <div className="stadium-overlay-top">
          <span className="stadium-pill">3D • {ZONE_LABELS[pitchZone]}</span>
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

        <div className="stadium-subtitle-stack">
          <div className="stadium-subtitle-card">
            <span className="stadium-callout-tag">
              {activeBeat?.tag || 'POZİSYON'}
            </span>
            <p className="stadium-subtitle-text">{activeSubtitle}</p>
          </div>
          <div className="segment-progress-bar" aria-hidden="true">
            {Array.from({ length: 6 }).map((_, idx) => {
              const segFill = Math.max(0, Math.min(1, progressRatio * 6 - idx))
              return (
                <div className="segment-track" key={idx}>
                  <div className="segment-fill" style={{ width: `${segFill * 100}%` }} />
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
          onClick={() => setSpeed((s) => (s === 1 ? 0.5 : s === 0.5 ? 1.5 : 1))}
        >
          {speed}×
        </button>
      </div>

      {/* 3D Video Kaydet */}
      <div className="record-bar">
        <button
          type="button"
          className={`btn-secondary record-btn${isRecording ? ' is-rec' : ''}`}
          onClick={handleRecordVideo}
        >
          {isRecording ? '⏹ Kaydı Durdur' : '● 3D Videoyu Kaydet'}
        </button>
        {recordMsg && <span className="panel-hint">{recordMsg}</span>}
      </div>

      {/* Pozisyon 360 Stüdyo */}
      {!compactStudio && (
      <div className="studio-box">
        <div className="options-collapse-head">
          <div>
            <div className="studio-heading">Çizimler, Formalar, İsimler ve Anlatım</div>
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
            {/* Saha Bölgesi (Ceza sahası / Orta saha) */}
            <div className="kit-section">
              <div className="kit-label">Saha Bölgesi (Kamera Açısı)</div>
              <div className="kit-chips">
                {(['penalty_left', 'penalty_right', 'midfield'] as PitchZone[]).map((z) => (
                  <button
                    key={z}
                    type="button"
                    className={`kit-chip${pitchZone === z ? ' is-selected' : ''}`}
                    onClick={() => setPitchZone(z)}
                  >
                    {ZONE_LABELS[z]}
                  </button>
                ))}
              </div>
            </div>

            {/* Taktik Çizim Ekle (Pas / Koşu / Şut / Bölge) */}
            <div className="kit-section">
              <div className="kit-label">
                Pozisyon Çizimleri ({tacticalEvents.length} aktif ok/bölge)
              </div>
              <div className="kit-chips">
                {(['pass', 'run', 'shot', 'zone'] as TacticalEvent['type'][]).map((tp) => (
                  <button
                    key={tp}
                    type="button"
                    className={`kit-chip${drawType === tp ? ' is-selected' : ''}`}
                    onClick={() => setDrawType(tp)}
                  >
                    {EVENT_TYPE_LABEL[tp]}
                  </button>
                ))}
              </div>

              <div className="draw-form-row">
                <select
                  className="studio-mini-input"
                  value={drawFromId}
                  onChange={(e) => setDrawFromId(e.target.value)}
                  aria-label="Başlangıç oyuncusu"
                >
                  {keyPlayers.map((kp) => (
                    <option key={kp.id} value={kp.id}>
                      {playerLabel(kp.id)}
                    </option>
                  ))}
                </select>
                {drawType !== 'zone' && drawType !== 'shot' && (
                  <select
                    className="studio-mini-input"
                    value={drawToId}
                    onChange={(e) => setDrawToId(e.target.value)}
                    aria-label="Hedef"
                  >
                    <option value="goal">Kale</option>
                    {keyPlayers.map((kp) => (
                      <option key={kp.id} value={kp.id}>
                        → {playerLabel(kp.id)}
                      </option>
                    ))}
                  </select>
                )}
                <button type="button" className="btn-secondary draw-add-btn" onClick={handleAddDrawing}>
                  + Çiz ({currentTime.toFixed(1)}sn)
                </button>
              </div>
              <input
                type="text"
                maxLength={32}
                placeholder="İsteğe bağlı çizim notu (ör. Savunma arkası pas)"
                value={drawNote}
                onChange={(e) => setDrawNote(e.target.value)}
                className="studio-mini-input"
              />

              {tacticalEvents.length > 0 && (
                <div className="event-chips-list">
                  {tacticalEvents.map((ev) => (
                    <div className="event-item-row" key={ev.id}>
                      <button
                        type="button"
                        className="event-jump-btn"
                        onClick={() => handleSeek(ev.start)}
                      >
                        <span className={`event-dot event-dot-${ev.type}`} />
                        <span>
                          {ev.label || EVENT_TYPE_LABEL[ev.type]} ({ev.start.toFixed(1)}–{ev.end.toFixed(1)}sn)
                        </span>
                      </button>
                      <button
                        type="button"
                        className="event-del-btn"
                        title="Çizimi sil"
                        onClick={() =>
                          setTacticalEvents((prev) => prev.filter((item) => item.id !== ev.id))
                        }
                      >
                        Sil
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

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
                      teamOverrides[kp.id] !== undefined ? teamOverrides[kp.id] : kp.team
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
                          title="Takım / Kaleci değiştir"
                          onClick={() =>
                            setTeamOverrides((prev) => ({
                              ...prev,
                              [kp.id]: effTeam === 0 ? 1 : effTeam === 1 ? 2 : 0,
                            }))
                          }
                        >
                          <span
                            className="color-dot"
                            style={{
                              backgroundColor:
                                effTeam === 2
                                  ? GK_KIT.primary
                                  : effTeam === 0
                                    ? teamAKit.primary
                                    : teamBKit.primary,
                            }}
                          />
                          {effTeam === 2 ? 'K' : effTeam === 0 ? 'A' : 'B'}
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
      )}

      {trackingDownloadUrl && (
        <a href={trackingDownloadUrl} download className="btn-secondary unity-json-link">
          Unity / 3D Takip Verisini İndir (tracking.json)
        </a>
      )}
    </div>
  )
}
