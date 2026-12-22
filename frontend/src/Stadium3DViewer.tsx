import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import type { TrackingFrame, TrackingPayload, TrackingPlayerFrame } from './types'

type CameraPreset = 'pozisyon360' | 'broadcast' | 'topdown' | 'free'

interface Stadium3DViewerProps {
  tracking: TrackingPayload
  trackingDownloadUrl?: string | null
}

interface PlayerRig {
  group: THREE.Group
  leftLeg: THREE.Object3D
  rightLeg: THREE.Object3D
  leftArm: THREE.Object3D
  rightArm: THREE.Object3D
  arrow: THREE.Group
  labelSprite: THREE.Sprite
  team: number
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

  // 18 bicilmis cim seridi
  const stripes = 18
  const stripeW = w / stripes
  for (let i = 0; i < stripes; i++) {
    ctx.fillStyle = i % 2 === 0 ? '#277434' : '#21652c'
    ctx.fillRect(i * stripeW, 0, stripeW + 1, h)
  }

  // Hafif dogal cim dokusu
  ctx.fillStyle = 'rgba(255,255,255,0.025)'
  for (let i = 0; i < 4000; i++) {
    ctx.fillRect(Math.random() * w, Math.random() * h, 2, 2)
  }

  const sx = (m: number) => (m / PITCH_LEN) * w
  const sy = (m: number) => (m / PITCH_WID) * h

  ctx.strokeStyle = 'rgba(244, 249, 245, 0.92)'
  ctx.fillStyle = 'rgba(244, 249, 245, 0.92)'
  ctx.lineWidth = 6

  // Dis cizgiler
  ctx.strokeRect(sx(0.4), sy(0.4), sx(PITCH_LEN - 0.8), sy(PITCH_WID - 0.8))

  // Orta cizgi & orta daire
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

  // Sol ve sag ceza sahalari + altipas + penalti noktasi + yay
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

function createBadgeSprite(label: string, dotHex: string): THREE.Sprite {
  const c = document.createElement('canvas')
  c.width = 256
  c.height = 80
  const ctx = c.getContext('2d')!

  ctx.clearRect(0, 0, c.width, c.height)
  ctx.fillStyle = 'rgba(13, 19, 27, 0.88)'
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)'
  ctx.lineWidth = 3

  const r = 28
  ctx.beginPath()
  ctx.roundRect(14, 12, c.width - 28, c.height - 24, r)
  ctx.fill()
  ctx.stroke()

  // Takim renk noktasi
  ctx.fillStyle = dotHex
  ctx.beginPath()
  ctx.arc(46, c.height / 2, 10, 0, Math.PI * 2)
  ctx.fill()

  // Oyuncu etiketi
  ctx.fillStyle = '#f8fafc'
  ctx.font = 'bold 30px -apple-system, BlinkMacSystemFont, sans-serif'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.fillText(label.slice(0, 12), 68, c.height / 2 + 1)

  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false })
  const sprite = new THREE.Sprite(mat)
  sprite.scale.set(3.2, 1.0, 1)
  sprite.position.set(0, 2.75, 0)
  sprite.renderOrder = 10
  return sprite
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
  team: number,
  kitHex: string,
  customLabel?: string,
): PlayerRig {
  const group = new THREE.Group()

  const kitColor = new THREE.Color(kitHex)
  const lum = kitColor.r * 0.299 + kitColor.g * 0.587 + kitColor.b * 0.114
  const shortsColor = lum > 0.65 ? new THREE.Color('#1e293b') : new THREE.Color('#f1f5f9')

  const kitMat = new THREE.MeshStandardMaterial({ color: kitColor, roughness: 0.55 })
  const shortsMat = new THREE.MeshStandardMaterial({ color: shortsColor, roughness: 0.6 })
  const skinMat = new THREE.MeshStandardMaterial({ color: 0xe6b89c, roughness: 0.65 })
  const hairMat = new THREE.MeshStandardMaterial({ color: 0x1e1b18, roughness: 0.8 })
  const bootMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.4 })

  // Ayak halkasi
  const ringGeo = new THREE.RingGeometry(0.62, 0.82, 28)
  ringGeo.rotateX(-Math.PI / 2)
  const ringMat = new THREE.MeshBasicMaterial({
    color: kitColor,
    transparent: true,
    opacity: 0.85,
    side: THREE.DoubleSide,
  })
  const ring = new THREE.Mesh(ringGeo, ringMat)
  ring.position.y = 0.04
  group.add(ring)

  // Govde (3D forma)
  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.26, 0.72, 12), kitMat)
  torso.position.y = 1.24
  torso.castShadow = true
  group.add(torso)

  // Sort
  const shorts = new THREE.Mesh(new THREE.CylinderGeometry(0.27, 0.29, 0.32, 12), shortsMat)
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

  // Hareketli bacaklar (kalca eksenli)
  const makeLeg = (xOff: number) => {
    const pivot = new THREE.Group()
    pivot.position.set(xOff, 0.72, 0)
    const legMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.075, 0.62, 8), skinMat)
    legMesh.position.y = -0.31
    legMesh.castShadow = true
    pivot.add(legMesh)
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
    const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.075, 0.26, 8), kitMat)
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

  // 3D Parlak Sari Zemin Oku (oyuncunun bakis yonunde +Z)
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

  // Oyuncu ustu Pozisyon 360 koyu rozet
  const labelSprite = createBadgeSprite(customLabel || `#${trackId}`, kitHex)
  group.add(labelSprite)

  return { group, leftLeg, rightLeg, leftArm, rightArm, arrow, labelSprite, team }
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

  const presetRef = useRef<CameraPreset>(cameraPreset)
  const playingRef = useRef<boolean>(isPlaying)
  const speedRef = useRef<number>(speed)
  const timeRef = useRef<number>(0)
  const orbitRef = useRef({ yaw: -0.45, pitch: 0.48, dist: 38 })

  useEffect(() => {
    presetRef.current = cameraPreset
  }, [cameraPreset])

  useEffect(() => {
    playingRef.current = isPlaying
  }, [isPlaying])

  useEffect(() => {
    speedRef.current = speed
  }, [speed])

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

    // Stadyum isiklandirmasi
    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x164e24, 0.85)
    scene.add(hemi)

    const sun = new THREE.DirectionalLight(0xfffbeb, 1.35)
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

    // Saha disi koyu yesil alan
    const apron = new THREE.Mesh(
      new THREE.PlaneGeometry(PITCH_LEN + 26, PITCH_WID + 24),
      new THREE.MeshStandardMaterial({ color: 0x184b22, roughness: 0.92 }),
    )
    apron.rotation.x = -Math.PI / 2
    apron.position.set(PITCH_LEN / 2, -0.02, PITCH_WID / 2)
    apron.receiveShadow = true
    scene.add(apron)

    // Gercek 105m x 68m dokulu 3D saha
    const pitchTex = createPitchTexture()
    const pitch = new THREE.Mesh(
      new THREE.PlaneGeometry(PITCH_LEN, PITCH_WID),
      new THREE.MeshStandardMaterial({ map: pitchTex, roughness: 0.85 }),
    )
    pitch.rotation.x = -Math.PI / 2
    pitch.position.set(PITCH_LEN / 2, 0, PITCH_WID / 2)
    pitch.receiveShadow = true
    scene.add(pitch)

    // 3D Kaleler (sol ve sag)
    scene.add(buildGoal(0.3, 1))
    scene.add(buildGoal(PITCH_LEN - 0.3, -1))

    // 3D Stadyum tribunleri ve reklam panolari
    const standMat = new THREE.MeshStandardMaterial({ color: 0x151f2b, roughness: 0.9 })
    const boardMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.5 })
    const addStandSide = (
      x: number,
      z: number,
      lenX: number,
      lenZ: number,
      tiers = 3,
    ) => {
      const board = new THREE.Mesh(new THREE.BoxGeometry(lenX, 1.1, lenZ), boardMat)
      board.position.set(x, 0.55, z)
      scene.add(board)
      for (let t = 0; t < tiers; t++) {
        const offset = 3.2 + t * 3.6
        const sx = lenX > lenZ ? lenX + 6 : 3.2
        const sz = lenX > lenZ ? 3.2 : lenZ + 6
        const tx = lenX > lenZ ? x : x + Math.sign(x - PITCH_LEN / 2) * offset
        const tz = lenX > lenZ ? z + Math.sign(z - PITCH_WID / 2) * offset : z
        const tier = new THREE.Mesh(
          new THREE.BoxGeometry(sx, 2.2 + t * 2.2, sz),
          standMat,
        )
        tier.position.set(tx, (2.2 + t * 2.2) / 2, tz)
        scene.add(tier)
      }
    }
    addStandSide(PITCH_LEN / 2, -5.5, PITCH_LEN + 8, 0.7)
    addStandSide(PITCH_LEN / 2, PITCH_WID + 5.5, PITCH_LEN + 8, 0.7)
    addStandSide(-6.5, PITCH_WID / 2, 0.7, PITCH_WID + 8)
    addStandSide(PITCH_LEN + 6.5, PITCH_WID / 2, 0.7, PITCH_WID + 8)

    // 4 Stadyum projektor kulesi
    const towerMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.6 })
    const lampMat = new THREE.MeshBasicMaterial({ color: 0xfef9c3 })
    const corners: [number, number][] = [
      [-10, -10],
      [PITCH_LEN + 10, -10],
      [-10, PITCH_WID + 10],
      [PITCH_LEN + 10, PITCH_WID + 10],
    ]
    for (const [cx, cz] of corners) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.65, 34, 8), towerMat)
      pole.position.set(cx, 17, cz)
      scene.add(pole)
      const head = new THREE.Mesh(new THREE.BoxGeometry(4.5, 2.0, 1.2), lampMat)
      head.position.set(cx, 34, cz)
      head.lookAt(PITCH_LEN / 2, 0, PITCH_WID / 2)
      scene.add(head)
    }

    // 3D Top
    const ballMesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.32, 16, 16),
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.3 }),
    )
    ballMesh.castShadow = true
    ballMesh.visible = false
    scene.add(ballMesh)

    // Oyuncu havuzu
    const teamAColor = tracking.teams?.['0']?.color || '#f8fafc'
    const teamBColor = tracking.teams?.['1']?.color || '#2563eb'
    const rigs = new Map<number, PlayerRig>()

    // Dokunmatik / fare ile serbest 3D kamera dondurme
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

    const renderLoop = (now: number) => {
      animId = window.requestAnimationFrame(renderLoop)
      const dt = Math.min(0.08, (now - lastTs) / 1000)
      lastTs = now

      if (playingRef.current && frames.length > 0) {
        timeRef.current += dt * speedRef.current
        if (timeRef.current > duration) timeRef.current = 0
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

        for (const p of frameA.players) {
          activeIds.add(p.id)
          const pNext = nextMap.get(p.id)
          const x = pNext ? p.x + (pNext.x - p.x) * alpha : p.x
          const z = pNext ? p.z + (pNext.z - p.z) * alpha : p.z

          let rig = rigs.get(p.id)
          if (!rig) {
            const colorHex = p.team === 0 ? teamAColor : teamBColor
            rig = build3DPlayer(p.id, p.team, colorHex)
            scene.add(rig.group)
            rigs.set(p.id, rig)
          }

          rig.group.visible = true
          rig.group.position.set(x, 0, z)

          const speedMag = Math.hypot(p.vx, p.vz)
          if (speedMag > 0.35) {
            const targetYaw = Math.atan2(p.vx, p.vz)
            const curYaw = rig.group.rotation.y
            let diff = targetYaw - curYaw
            while (diff > Math.PI) diff -= Math.PI * 2
            while (diff < -Math.PI) diff += Math.PI * 2
            rig.group.rotation.y = curYaw + diff * Math.min(1, dt * 10)

            // Kosu bacak/kol animasyonu
            const phase = now * 0.011 + p.id * 1.7
            const amp = Math.min(0.65, 0.25 + speedMag * 0.12)
            rig.leftLeg.rotation.x = Math.sin(phase) * amp
            rig.rightLeg.rotation.x = -Math.sin(phase) * amp
            rig.leftArm.rotation.x = -Math.sin(phase) * amp * 0.8
            rig.rightArm.rotation.x = Math.sin(phase) * amp * 0.8

            // Parlak sari 3D hareket oku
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

          sumX += x
          sumZ += z
          count++
        }

        for (const [id, rig] of rigs.entries()) {
          if (!activeIds.has(id)) {
            rig.group.visible = false
          }
        }

        if (frameA.ball) {
          const bNext = frameB.ball
          const bx = bNext ? frameA.ball.x + (bNext.x - frameA.ball.x) * alpha : frameA.ball.x
          const bz = bNext ? frameA.ball.z + (bNext.z - frameA.ball.z) * alpha : frameA.ball.z
          ballMesh.visible = true
          ballMesh.position.set(bx, 0.34, bz)
          sumX = bx * 0.4 + (count > 0 ? (sumX / count) * 0.6 : bx * 0.6)
          sumZ = bz * 0.4 + (count > 0 ? (sumZ / count) * 0.6 : bz * 0.6)
          count = 1
        } else {
          ballMesh.visible = false
        }

        if (count > 0) {
          const targetFocus = new THREE.Vector3(sumX / count, 1.2, sumZ / count)
          focusSmooth.lerp(targetFocus, Math.min(1, dt * 3.5))
        }
      }

      // Secili kamera acisina gore 3D kamerayi konumlandir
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
  }

  return (
    <div className="stadium-3d-wrap">
      <div className="stadium-3d-stage">
        <div ref={mountRef} className="stadium-3d-canvas" id="stadium-3d-canvas" />
        <div className="stadium-overlay-top">
          <span className="stadium-pill">3D STADYUM • 60 FPS</span>
          <span className="stadium-hint-pill">Parmağınızla 360° döndürün</span>
        </div>
        {tracking.title && (
          <div className="stadium-overlay-bottom">
            <span className="stadium-callout-tag">POZİSYON</span>
            <span className="stadium-callout-text">{tracking.title}</span>
          </div>
        )}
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
