import { useEffect, useRef, useState } from 'react'

type DrawTool = 'view' | 'arrow' | 'shot' | 'run' | 'circle' | 'pen'

interface DrawShape {
  tool: Exclude<DrawTool, 'view'>
  color: string
  points: { x: number; y: number }[] // 0..1 normalize koordinatlar
}

interface VideoTelestratorProps {
  videoUrl: string | null
  videoFileName?: string | null
  onPickVideo?: (file: File | null) => void
  compact?: boolean
}

const COLORS = [
  { hex: '#facc15', label: 'Sarı' },
  { hex: '#38bdf8', label: 'Mavi' },
  { hex: '#f97316', label: 'Turuncu' },
  { hex: '#ef4444', label: 'Kırmızı' },
  { hex: '#f8fafc', label: 'Beyaz' },
]

function drawArrowOnCtx(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color: string,
  lineWidth: number,
  dashed = false,
) {
  const angle = Math.atan2(y2 - y1, x2 - x1)
  const headLen = Math.max(12, lineWidth * 3.8)
  ctx.save()
  ctx.strokeStyle = color
  ctx.fillStyle = color
  ctx.lineWidth = lineWidth
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.shadowColor = 'rgba(0,0,0,0.65)'
  ctx.shadowBlur = 4
  if (dashed) ctx.setLineDash([lineWidth * 2.4, lineWidth * 1.8])
  ctx.beginPath()
  ctx.moveTo(x1, y1)
  ctx.lineTo(x2 - Math.cos(angle) * (headLen * 0.6), y2 - Math.sin(angle) * (headLen * 0.6))
  ctx.stroke()

  ctx.setLineDash([])
  ctx.beginPath()
  ctx.moveTo(x2, y2)
  ctx.lineTo(
    x2 - headLen * Math.cos(angle - Math.PI / 6),
    y2 - headLen * Math.sin(angle - Math.PI / 6),
  )
  ctx.lineTo(
    x2 - headLen * Math.cos(angle + Math.PI / 6),
    y2 - headLen * Math.sin(angle + Math.PI / 6),
  )
  ctx.closePath()
  ctx.fill()
  ctx.restore()
}

function renderShapesToCtx(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  shapes: DrawShape[],
) {
  const lw = Math.max(3, Math.round(Math.min(w, h) * 0.011))
  for (const sh of shapes) {
    if (!sh.points.length) continue
    const p0 = sh.points[0]
    const pLast = sh.points[sh.points.length - 1]
    const x1 = p0.x * w
    const y1 = p0.y * h
    const x2 = pLast.x * w
    const y2 = pLast.y * h

    if (sh.tool === 'arrow' || sh.tool === 'shot') {
      drawArrowOnCtx(ctx, x1, y1, x2, y2, sh.color, sh.tool === 'shot' ? lw * 1.25 : lw, false)
    } else if (sh.tool === 'run') {
      drawArrowOnCtx(ctx, x1, y1, x2, y2, sh.color, lw, true)
    } else if (sh.tool === 'circle') {
      const r = Math.hypot(x2 - x1, y2 - y1)
      ctx.save()
      ctx.strokeStyle = sh.color
      ctx.lineWidth = lw
      ctx.fillStyle = `${sh.color}26`
      ctx.beginPath()
      ctx.arc(x1, y1, Math.max(10, r), 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
      ctx.restore()
    } else if (sh.tool === 'pen') {
      ctx.save()
      ctx.strokeStyle = sh.color
      ctx.lineWidth = lw
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      ctx.shadowColor = 'rgba(0,0,0,0.6)'
      ctx.shadowBlur = 3
      ctx.beginPath()
      sh.points.forEach((pt, idx) => {
        if (idx === 0) ctx.moveTo(pt.x * w, pt.y * h)
        else ctx.lineTo(pt.x * w, pt.y * h)
      })
      ctx.stroke()
      ctx.restore()
    }
  }
}

export default function VideoTelestrator({
  videoUrl,
  videoFileName,
  onPickVideo,
  compact = false,
}: VideoTelestratorProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const wrapRef = useRef<HTMLDivElement | null>(null)

  const [tool, setTool] = useState<DrawTool>('arrow')
  const [color, setColor] = useState<string>('#facc15')
  const [shapes, setShapes] = useState<DrawShape[]>([])
  const [draft, setDraft] = useState<DrawShape | null>(null)
  const [isPlaying, setIsPlaying] = useState(false)
  const [curTime, setCurTime] = useState(0)
  const [dur, setDur] = useState(0)
  const [saveMsg, setSaveMsg] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    const wrap = wrapRef.current
    if (!canvas || !wrap) return
    const syncSize = () => {
      const rect = wrap.getBoundingClientRect()
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const cw = Math.max(1, Math.round(rect.width * dpr))
      const ch = Math.max(1, Math.round(rect.height * dpr))
      if (canvas.width !== cw || canvas.height !== ch) {
        canvas.width = cw
        canvas.height = ch
      }
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      renderShapesToCtx(ctx, canvas.width, canvas.height, draft ? [...shapes, draft] : shapes)
    }
    syncSize()
    const obs = new ResizeObserver(syncSize)
    obs.observe(wrap)
    return () => obs.disconnect()
  }, [shapes, draft, videoUrl])

  const getNormPt = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    return {
      x: Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width))),
      y: Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height))),
    }
  }

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (tool === 'view') return
    e.currentTarget.setPointerCapture(e.pointerId)
    // Cizime basladiginda videoyu duraklat ki kullanici kare ustune net cizsin
    if (videoRef.current && !videoRef.current.paused) {
      videoRef.current.pause()
      setIsPlaying(false)
    }
    const pt = getNormPt(e)
    const activeColor = tool === 'shot' ? '#f97316' : tool === 'run' ? '#38bdf8' : color
    setDraft({ tool, color: activeColor, points: [pt] })
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!draft) return
    const pt = getNormPt(e)
    setDraft((prev) => {
      if (!prev) return null
      if (prev.tool === 'pen') {
        return { ...prev, points: [...prev.points, pt] }
      }
      return { ...prev, points: [prev.points[0], pt] }
    })
  }

  const handlePointerUp = () => {
    if (!draft) return
    const p0 = draft.points[0]
    const p1 = draft.points[draft.points.length - 1]
    const moved = Math.hypot(p1.x - p0.x, p1.y - p0.y)
    if (moved > 0.015 || draft.points.length > 2) {
      setShapes((prev) => [...prev, draft])
    }
    setDraft(null)
  }

  const handleTogglePlay = () => {
    const v = videoRef.current
    if (!v) return
    if (v.paused) {
      void v.play()
      setIsPlaying(true)
    } else {
      v.pause()
      setIsPlaying(false)
    }
  }

  const handleStep = (delta: number) => {
    const v = videoRef.current
    if (!v) return
    v.pause()
    setIsPlaying(false)
    const next = Math.max(0, Math.min(dur || v.duration || 0, v.currentTime + delta))
    v.currentTime = next
    setCurTime(next)
  }

  const handleSaveSnapshot = () => {
    const v = videoRef.current
    if (!v || !v.videoWidth || !v.videoHeight) return
    const out = document.createElement('canvas')
    out.width = v.videoWidth
    out.height = v.videoHeight
    const ctx = out.getContext('2d')
    if (!ctx) return
    ctx.drawImage(v, 0, 0, out.width, out.height)
    renderShapesToCtx(ctx, out.width, out.height, shapes)
    out.toBlob((blob) => {
      if (!blob) return
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `taktik-kare-${curTime.toFixed(1)}sn.png`
      document.body.appendChild(a)
      a.click()
      a.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      setSaveMsg('Çizimli kare PNG olarak kaydedildi.')
      window.setTimeout(() => setSaveMsg(null), 2600)
    }, 'image/png')
  }

  return (
    <div className="telestrator-wrap">
      <div className="telestrator-head">
        <div>
          <div className="studio-heading">Referans Video & Elle Çizim Aracı</div>
          <div className="panel-hint">
            Videoyu istediğin karede durdur, parmağınla ok/halka çiz ve 3D sahneye bakarak yerleştir
          </div>
        </div>
        {onPickVideo && (
          <div className="telestrator-file-wrap">
            <input
              ref={fileRef}
              type="file"
              accept="video/mp4,video/quicktime,video/*,.mp4,.mov,.m4v"
              className="sr-input"
              onChange={(e) => {
                const f = e.target.files?.[0] ?? null
                if (f) onPickVideo(f)
              }}
            />
            <button
              type="button"
              className="server-toggle-btn"
              onClick={() => fileRef.current?.click()}
            >
              {videoUrl ? 'Video Değiştir' : 'Video Seç'}
            </button>
          </div>
        )}
      </div>

      {!videoUrl ? (
        <button
          type="button"
          className="telestrator-empty"
          onClick={() => fileRef.current?.click()}
        >
          <span className="telestrator-empty-title">
            Galeriden Referans Maç Videosu Ekle (İsteğe Bağlı)
          </span>
          <span className="telestrator-empty-sub">
            Sunucuya yükleme yapılmaz — anında iPhone’unda açılır ve üstüne elle çizim yapabilirsin.
          </span>
        </button>
      ) : (
        <>
          <div
            ref={wrapRef}
            className={`telestrator-stage${compact ? ' is-compact' : ''}`}
          >
            <video
              ref={videoRef}
              src={videoUrl}
              playsInline
              preload="metadata"
              className="telestrator-video"
              onLoadedMetadata={(e) => {
                const d = e.currentTarget.duration
                if (Number.isFinite(d)) setDur(d)
              }}
              onTimeUpdate={(e) => setCurTime(e.currentTarget.currentTime)}
              onPause={() => setIsPlaying(false)}
              onPlay={() => setIsPlaying(true)}
            />
            <canvas
              ref={canvasRef}
              className={`telestrator-canvas${tool === 'view' ? ' is-passthrough' : ''}`}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
            />
            {videoFileName && (
              <span className="telestrator-time-badge">
                {curTime.toFixed(1)} / {dur.toFixed(1)} sn
              </span>
            )}
          </div>

          {/* Kare Kare İlerleme Çubuğu */}
          <div className="telestrator-playback">
            <button type="button" className="btn-secondary mini-btn" onClick={() => handleStep(-0.2)}>
              -0.2s
            </button>
            <button type="button" className="btn-secondary mini-btn" onClick={handleTogglePlay}>
              {isPlaying ? 'Duraklat' : 'Oynat'}
            </button>
            <button type="button" className="btn-secondary mini-btn" onClick={() => handleStep(0.2)}>
              +0.2s
            </button>
            <input
              type="range"
              min={0}
              max={Math.max(0.1, dur)}
              step={0.05}
              value={Math.min(dur || 0, curTime)}
              onChange={(e) => {
                const val = parseFloat(e.target.value)
                if (videoRef.current) videoRef.current.currentTime = val
                setCurTime(val)
              }}
              className="range-slider playback-slider"
              aria-label="Referans video zamanı"
            />
          </div>

          {/* Elle Çizim Araç Çubuğu */}
          <div className="telestrator-toolbar" role="group" aria-label="Video çizim araçları">
            {(
              [
                ['arrow', 'Sarı Ok'],
                ['run', 'Koşu'],
                ['shot', 'Şut'],
                ['circle', 'Halka'],
                ['pen', 'Kalem'],
                ['view', 'İzle'],
              ] as [DrawTool, string][]
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                className={`kit-chip${tool === k ? ' is-selected' : ''}`}
                onClick={() => setTool(k)}
              >
                {lbl}
              </button>
            ))}
          </div>

          <div className="telestrator-actions">
            <div className="color-palette" role="group" aria-label="Çizim rengi">
              {COLORS.map((c) => (
                <button
                  key={c.hex}
                  type="button"
                  title={c.label}
                  className={`color-dot-btn${color === c.hex ? ' is-active' : ''}`}
                  style={{ backgroundColor: c.hex }}
                  onClick={() => setColor(c.hex)}
                />
              ))}
            </div>
            <div className="telestrator-btn-group">
              <button
                type="button"
                className="server-toggle-btn"
                disabled={shapes.length === 0}
                onClick={() => setShapes((prev) => prev.slice(0, -1))}
              >
                Geri Al
              </button>
              <button
                type="button"
                className="server-toggle-btn"
                disabled={shapes.length === 0}
                onClick={() => setShapes([])}
              >
                Temizle
              </button>
              <button
                type="button"
                className="btn-secondary mini-btn save-snap-btn"
                onClick={handleSaveSnapshot}
              >
                Kare Kaydet
              </button>
            </div>
          </div>

          {saveMsg && <div className="telestrator-toast">{saveMsg}</div>}
        </>
      )}
    </div>
  )
}
