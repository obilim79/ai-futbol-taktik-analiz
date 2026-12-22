import { useCallback, useEffect, useRef, useState } from 'react'
import {
  cancelAnalysisJob,
  checkBackendHealth,
  fetchJobStatus,
  fetchTrackingData,
  getApiBaseUrl,
  getEnvApiBaseUrl,
  resolveApiUrl,
  setRuntimeApiBaseUrl,
  uploadVideoForAnalysis,
} from './api'
import ManualTacticalStudio from './ManualTacticalStudio'
import Stadium3DViewer from './Stadium3DViewer'
import type {
  AnalysisOptions,
  HealthResponse,
  JobStatusResponse,
  TrackingPayload,
  UploadProgressInfo,
} from './types'

const DEFAULT_OPTIONS: AnalysisOptions = {
  renderMode: 'pitch_3d',
  tacticalTitle: '',
  drawCircles: true,
  drawIds: true,
  drawArrows: true,
  drawTrails: true,
  drawHud: true,
  preserveAudio: true,
  confThreshold: 0.25,
  maxDurationSec: 15,
}

const DURATION_CHOICES = [
  { label: '15 sn', value: 15 },
  { label: '30 sn', value: 30 },
  { label: '60 sn', value: 60 },
  { label: 'Tümü', value: 0 },
]

function formatFileSize(bytes: number): string {
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(0)} KB`
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function formatDuration(sec: number | null): string {
  if (sec === null || !Number.isFinite(sec)) return '—'
  const m = Math.floor(sec / 60)
  const s = Math.round(sec % 60)
  return m > 0 ? `${m} dk ${s} sn` : `${s} sn`
}

export default function App() {
  const [workspaceMode, setWorkspaceMode] = useState<'manual' | 'auto'>('manual')
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [videoDuration, setVideoDuration] = useState<number | null>(null)
  const [isDragging, setIsDragging] = useState(false)
  const [options, setOptions] = useState<AnalysisOptions>(DEFAULT_OPTIONS)
  const [showAdvancedOptions, setShowAdvancedOptions] = useState(false)

  const [apiBaseUrl, setApiBaseUrl] = useState<string>(() => getApiBaseUrl())
  const [apiInput, setApiInput] = useState<string>(() => getApiBaseUrl())
  const [showServerConfig, setShowServerConfig] = useState(false)
  const [serverStatus, setServerStatus] = useState<'checking' | 'online' | 'offline'>('checking')
  const [serverHealth, setServerHealth] = useState<HealthResponse | null>(null)
  const [serverError, setServerError] = useState<string | null>(null)

  const [phase, setPhase] = useState<'idle' | 'uploading' | 'analyzing' | 'completed'>('idle')
  const [uploadProgress, setUploadProgress] = useState<UploadProgressInfo>({
    percent: 0,
    loadedBytes: 0,
    totalBytes: 0,
  })
  const [job, setJob] = useState<JobStatusResponse | null>(null)
  const [trackingData, setTrackingData] = useState<TrackingPayload | null>(null)
  const [resultTab, setResultTab] = useState<'3d' | 'video'>('3d')
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const activePollTokenRef = useRef<number>(0)

  const verifyConnection = useCallback(async (targetUrl?: string) => {
    setServerStatus('checking')
    setServerError(null)
    try {
      const info = await checkBackendHealth(targetUrl)
      setServerHealth(info)
      setServerStatus('online')
    } catch (err) {
      setServerHealth(null)
      setServerStatus('offline')
      setServerError(
        err instanceof Error ? err.message : 'Sunucuya ulaşılamadı.',
      )
    }
  }, [])

  useEffect(() => {
    void verifyConnection(apiBaseUrl)
  }, [apiBaseUrl, verifyConnection])

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl)
      activePollTokenRef.current += 1
    }
  }, [previewUrl])

  const handleSaveServerUrl = (e: React.FormEvent) => {
    e.preventDefault()
    const saved = setRuntimeApiBaseUrl(apiInput)
    setApiBaseUrl(saved)
    setApiInput(saved)
    void verifyConnection(saved)
  }

  const handleResetServerUrl = () => {
    setRuntimeApiBaseUrl('')
    const fallback = getEnvApiBaseUrl()
    setApiBaseUrl(fallback)
    setApiInput(fallback)
    void verifyConnection(fallback)
  }

  const handleFileSelect = (file: File | null) => {
    if (!file) return
    if (previewUrl) URL.revokeObjectURL(previewUrl)
    const objectUrl = URL.createObjectURL(file)
    setSelectedFile(file)
    setPreviewUrl(objectUrl)
    setVideoDuration(null)
    setJob(null)
    setTrackingData(null)
    setErrorMsg(null)
    setPhase('idle')
  }

  const handleDrop = (e: React.DragEvent<HTMLLabelElement>) => {
    e.preventDefault()
    setIsDragging(false)
    const dropped = e.dataTransfer.files?.[0]
    if (dropped) handleFileSelect(dropped)
  }

  const stopPolling = () => {
    activePollTokenRef.current += 1
  }

  const handleCancelAnalysis = async () => {
    stopPolling()
    const currentJobId = job?.job_id
    setPhase('idle')
    setJob(null)
    setTrackingData(null)
    setErrorMsg(null)
    if (currentJobId) {
      await cancelAnalysisJob(currentJobId)
    }
  }

  const handleStartAnalysis = async () => {
    if (!selectedFile) return
    stopPolling()
    setErrorMsg(null)
    setJob(null)
    setTrackingData(null)
    setUploadProgress({ percent: 0, loadedBytes: 0, totalBytes: selectedFile.size })
    setPhase('uploading')

    try {
      const createdJob = await uploadVideoForAnalysis(
        selectedFile,
        options,
        (info) => setUploadProgress(info),
      )
      setServerStatus('online')
      setJob(createdJob)
      setPhase('analyzing')

      const myToken = activePollTokenRef.current + 1
      activePollTokenRef.current = myToken

      // Ardisik uzun yoklama (long-poll ?wait=2) Cloud Run CPU'sunu kesintisiz %100 aktif tutar
      while (activePollTokenRef.current === myToken) {
        const latest = await fetchJobStatus(createdJob.job_id, 2)
        if (activePollTokenRef.current !== myToken) break
        setJob(latest)

        if (latest.status === 'completed') {
          if (latest.tracking_url) {
            const loadedTracking = await fetchTrackingData(latest.tracking_url)
            if (loadedTracking && loadedTracking.frames.length > 0) {
              setTrackingData(loadedTracking)
              setResultTab('3d')
            } else {
              setResultTab('video')
            }
          } else {
            setResultTab('video')
          }
          setPhase('completed')
          break
        }
        if (latest.status === 'cancelled') {
          setPhase('idle')
          break
        }
        if (latest.status === 'failed') {
          setPhase('idle')
          setErrorMsg(latest.error || latest.message || 'Analiz başarısız oldu.')
          break
        }
      }
    } catch (err) {
      setPhase('idle')
      setErrorMsg(
        err instanceof Error ? err.message : 'Video işlenirken hata oluştu.',
      )
    }
  }

  const handleReset = () => {
    stopPolling()
    if (job?.job_id && phase === 'analyzing') {
      void cancelAnalysisJob(job.job_id)
    }
    if (previewUrl) URL.revokeObjectURL(previewUrl)
    setSelectedFile(null)
    setPreviewUrl(null)
    setVideoDuration(null)
    setJob(null)
    setTrackingData(null)
    setErrorMsg(null)
    setUploadProgress({ percent: 0, loadedBytes: 0, totalBytes: 0 })
    setPhase('idle')
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  const isBusy = phase === 'uploading' || phase === 'analyzing'
  const displayedProgress =
    phase === 'uploading'
      ? uploadProgress.percent
      : Math.round(job?.progress_percent ?? 0)

  const stageLabel =
    phase === 'uploading'
      ? 'Video Yükleniyor'
      : job?.stage === 'encoding'
        ? 'MP4 Oluşturuluyor'
        : job?.stage === 'analyzing'
          ? 'Oyuncular Analiz Ediliyor'
          : 'Hazırlanıyor'

  const resolvedVideoUrl =
    job?.video_url ? resolveApiUrl(job.video_url, apiBaseUrl) : null
  const resolvedDownloadUrl =
    job?.download_url ? resolveApiUrl(job.download_url, apiBaseUrl) : null

  return (
    <main className="app-shell">
      <header className="app-header">
        <div className="brand-mark" aria-hidden="true">
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none">
            <rect
              x="2.5"
              y="4.5"
              width="19"
              height="15"
              rx="2.5"
              stroke="currentColor"
              strokeWidth="1.8"
            />
            <line
              x1="12"
              y1="4.5"
              x2="12"
              y2="19.5"
              stroke="currentColor"
              strokeWidth="1.5"
            />
            <circle cx="12" cy="12" r="2.7" stroke="currentColor" strokeWidth="1.5" />
            <path
              d="M6.5 9.5L9.5 12M9.5 12H7.2M9.5 12V9.7"
              stroke="#4ade80"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </div>
        <div>
          <h1 className="app-title">Futbol Taktik Analiz</h1>
          <p className="app-subtitle">
            Adım adım <strong>Pozisyon 360</strong> 3D animasyon kur veya
            gerçek videonun üzerine elle çiz.
          </p>
        </div>
      </header>

      {/* Çalışma Modu Seçici */}
      <div className="workspace-switcher" role="tablist" aria-label="Çalışma modu">
        <button
          type="button"
          role="tab"
          aria-selected={workspaceMode === 'manual'}
          id="tab-manual-studio"
          className={`segment-btn${workspaceMode === 'manual' ? ' is-active' : ''}`}
          onClick={() => setWorkspaceMode('manual')}
        >
          Manuel 3D Stüdyo (Önerilen)
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={workspaceMode === 'auto'}
          id="tab-auto-track"
          className={`segment-btn${workspaceMode === 'auto' ? ' is-active' : ''}`}
          onClick={() => setWorkspaceMode('auto')}
        >
          Otomatik Video Takip
        </button>
      </div>

      {workspaceMode === 'manual' ? (
        <ManualTacticalStudio />
      ) : (
        <>
      {/* Sunucu Bağlantı Durumu */}
      <section className="server-bar" aria-label="Sunucu bağlantı durumu">
        <div className="server-bar-top">
          <div className="server-status-wrap">
            <span
              className={`status-dot status-${serverStatus}`}
              aria-hidden="true"
            />
            <span className="server-status-text" id="server-status-text">
              {serverStatus === 'online'
                ? `Analiz Sunucusu Hazır • v9${serverHealth?.device === 'cuda' ? ' • GPU' : ''}`
                : serverStatus === 'checking'
                  ? 'Sunucu kontrol ediliyor...'
                  : 'Sunucu bağlantısı gerekli'}
            </span>
          </div>
          <button
            type="button"
            id="toggle-server-config-btn"
            className="server-toggle-btn"
            onClick={() => setShowServerConfig((prev) => !prev)}
          >
            {showServerConfig ? 'Kapat' : 'Sunucu Ayarı'}
          </button>
        </div>

        {(showServerConfig || serverStatus === 'offline') && (
          <form className="server-form" onSubmit={handleSaveServerUrl}>
            <label htmlFor="api-base-input" className="server-form-label">
              Analiz Sunucusu Adresi (ör. Google Colab HTTPS adresi)
            </label>
            <div className="server-input-row">
              <input
                id="api-base-input"
                type="url"
                inputMode="url"
                placeholder="https://ornek.trycloudflare.com"
                value={apiInput}
                onChange={(e) => setApiInput(e.target.value)}
                className="server-input"
              />
              <button
                type="submit"
                id="save-server-btn"
                className="btn-secondary"
              >
                Bağlan
              </button>
            </div>
            <div className="server-form-foot">
              <span className="server-hint">
                {serverError
                  ? serverError
                  : apiBaseUrl
                    ? `Aktif adres: ${apiBaseUrl}`
                    : 'Aynı alan adındaki varsayılan sunucu kullanılıyor.'}
              </span>
              {apiBaseUrl && (
                <button
                  type="button"
                  className="server-reset-link"
                  onClick={handleResetServerUrl}
                >
                  Varsayılana dön
                </button>
              )}
            </div>
          </form>
        )}
      </section>

      {errorMsg && (
        <div className="error-banner" role="alert" id="error-banner">
          {errorMsg}
        </div>
      )}

      {/* 1. Video Yükleme, Hızlı Başlatma ve Önizleme */}
      {phase !== 'completed' && (
        <section className="panel" aria-labelledby="upload-section-title">
          <div className="panel-header">
            <h2 className="panel-title" id="upload-section-title">
              1. Maç Videosu Seç
            </h2>
            <span className="panel-hint">MP4 / MOV • 10-30 sn önerilir</span>
          </div>

          {!selectedFile ? (
            <label
              htmlFor="video-file-input"
              className={`upload-zone${isDragging ? ' is-dragging' : ''}`}
              onDragOver={(e) => {
                e.preventDefault()
                setIsDragging(true)
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
            >
              <input
                ref={fileInputRef}
                id="video-file-input"
                type="file"
                accept="video/mp4,video/quicktime,video/*,.mp4,.mov,.m4v"
                className="sr-input"
                onChange={(e) => handleFileSelect(e.target.files?.[0] ?? null)}
              />
              <div className="upload-icon-wrap" aria-hidden="true">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
                  <path
                    d="M12 16V4M12 4L7.5 8.5M12 4L16.5 8.5"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <path
                    d="M4 16.5V18C4 19.1 4.9 20 6 20H18C19.1 20 20 19.1 20 18V16.5"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                  />
                </svg>
              </div>
              <span className="upload-primary-text">
                Galeriden veya Dosyalardan Video Seç
              </span>
              <span className="upload-secondary-text">
                iPhone Fotoğraflar veya Dosyalar’dan MP4 / MOV maç klibi seçin.
              </span>
            </label>
          ) : (
            <div>
              {previewUrl && (
                <div className="video-stage video-stage-compact">
                  <video
                    className="video-player video-player-compact"
                    src={previewUrl}
                    controls
                    playsInline
                    preload="metadata"
                    onLoadedMetadata={(e) => {
                      const dur = e.currentTarget.duration
                      if (Number.isFinite(dur)) setVideoDuration(dur)
                    }}
                  />
                </div>
              )}

              <div className="file-meta-bar">
                <div className="file-meta-info">
                  <div className="file-name">{selectedFile.name}</div>
                  <div className="file-specs">
                    {formatFileSize(selectedFile.size)} • Süre:{' '}
                    {formatDuration(videoDuration)}
                  </div>
                </div>
                <button
                  type="button"
                  id="change-video-btn"
                  className="btn-secondary"
                  disabled={isBusy}
                  onClick={handleReset}
                >
                  Değiştir
                </button>
              </div>

              {videoDuration !== null && videoDuration > 35 && (
                <div className="notice-bar">
                  Video {formatDuration(videoDuration)} uzunluğunda. Hızlı sonuç
                  için varsayılan olarak ilk {options.maxDurationSec || 30} saniye
                  analiz edilir.
                </div>
              )}

              <div className="mode-block">
                <div className="segmented-two" role="group" aria-label="Çıktı modu">
                  <button
                    type="button"
                    id="mode-pitch-3d-btn"
                    disabled={isBusy}
                    className={`segment-btn${
                      options.renderMode === 'pitch_3d' ? ' is-active' : ''
                    }`}
                    onClick={() =>
                      setOptions({ ...options, renderMode: 'pitch_3d' })
                    }
                  >
                    3D Saha (Shorts 9:16)
                  </button>
                  <button
                    type="button"
                    id="mode-real-btn"
                    disabled={isBusy}
                    className={`segment-btn${
                      options.renderMode === 'real' ? ' is-active' : ''
                    }`}
                    onClick={() =>
                      setOptions({ ...options, renderMode: 'real' })
                    }
                  >
                    Gerçek Video Üstü
                  </button>
                </div>

                {options.renderMode === 'pitch_3d' && (
                  <input
                    id="tactical-title-input"
                    type="text"
                    maxLength={60}
                    disabled={isBusy}
                    placeholder="Pozisyon başlığı (isteğe bağlı, ör. Savunma arkasına ara pası)"
                    value={options.tacticalTitle}
                    onChange={(e) =>
                      setOptions({ ...options, tacticalTitle: e.target.value })
                    }
                    className="server-input tactical-title-input"
                  />
                )}
              </div>

              <div className="action-row">
                <button
                  type="button"
                  id="start-analysis-btn"
                  className="btn-primary"
                  disabled={!selectedFile || isBusy}
                  onClick={handleStartAnalysis}
                >
                  {isBusy ? 'Analiz Devam Ediyor...' : 'Analizi Başlat'}
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {/* 2. İşlem İlerleme Göstergesi */}
      {isBusy && (
        <section
          className="panel"
          id="progress-panel"
          aria-live="polite"
          aria-label="İşlem ilerleme durumu"
        >
          <div className="progress-top">
            <span className="progress-stage">{stageLabel}</span>
            <span className="progress-pct">%{displayedProgress}</span>
          </div>
          <div className="progress-track">
            <div
              className="progress-fill"
              style={{ width: `${Math.max(3, displayedProgress)}%` }}
            />
          </div>
          <p className="progress-message">
            {phase === 'uploading'
              ? uploadProgress.totalBytes > 0
                ? `Video sunucuya yükleniyor (${formatFileSize(uploadProgress.loadedBytes)} / ${formatFileSize(uploadProgress.totalBytes)})...`
                : 'Video sunucuya aktarılıyor...'
              : job?.message || 'Kareler işleniyor...'}
          </p>

          {phase === 'analyzing' && job && (
            <div className="live-metrics">
              <div className="metric-cell">
                <div className="metric-label">Kare</div>
                <div className="metric-value">
                  {job.current_frame}/{job.total_frames || '—'}
                </div>
              </div>
              <div className="metric-cell">
                <div className="metric-label">Aktif Oyuncu</div>
                <div className="metric-value">{job.active_players}</div>
              </div>
              <div className="metric-cell">
                <div className="metric-label">Toplam Takip</div>
                <div className="metric-value">{job.unique_players}</div>
              </div>
            </div>
          )}

          <div className="action-row">
            <button
              type="button"
              id="cancel-analysis-btn"
              className="btn-secondary"
              onClick={handleCancelAnalysis}
            >
              Analizi İptal Et
            </button>
          </div>
        </section>
      )}

      {/* 3. Taktik İşaretleme Seçenekleri (İsteğe Bağlı Açılır) */}
      {phase !== 'completed' && !isBusy && (
        <section className="panel" aria-labelledby="options-section-title">
          <div className="options-collapse-head">
            <div>
              <h2 className="panel-title" id="options-section-title">
                Taktik İşaretleme Ayarları
              </h2>
              <span className="panel-hint">
                Daire, #ID, yön oku, iz ve ses açık • İlk{' '}
                {options.maxDurationSec === 0
                  ? 'tümü'
                  : `${options.maxDurationSec} sn`}
              </span>
            </div>
            <button
              type="button"
              id="toggle-options-btn"
              className="server-toggle-btn"
              onClick={() => setShowAdvancedOptions((prev) => !prev)}
            >
              {showAdvancedOptions ? 'Gizle' : 'Özelleştir'}
            </button>
          </div>

          {showAdvancedOptions && (
            <div className="options-body">
              <div className="options-grid">
                <label className="toggle-row">
                  <span className="toggle-label">Renkli Oyuncu Daireleri</span>
                  <span className="switch">
                    <input
                      type="checkbox"
                      checked={options.drawCircles}
                      onChange={(e) =>
                        setOptions({ ...options, drawCircles: e.target.checked })
                      }
                    />
                    <span className="switch-track" />
                  </span>
                </label>

                <label className="toggle-row">
                  <span className="toggle-label">Takip Numaraları (#ID)</span>
                  <span className="switch">
                    <input
                      type="checkbox"
                      checked={options.drawIds}
                      onChange={(e) =>
                        setOptions({ ...options, drawIds: e.target.checked })
                      }
                    />
                    <span className="switch-track" />
                  </span>
                </label>

                <label className="toggle-row">
                  <span className="toggle-label">Hareket Yönü Okları</span>
                  <span className="switch">
                    <input
                      type="checkbox"
                      checked={options.drawArrows}
                      onChange={(e) =>
                        setOptions({ ...options, drawArrows: e.target.checked })
                      }
                    />
                    <span className="switch-track" />
                  </span>
                </label>

                <label className="toggle-row">
                  <span className="toggle-label">Hareket İzleri</span>
                  <span className="switch">
                    <input
                      type="checkbox"
                      checked={options.drawTrails}
                      onChange={(e) =>
                        setOptions({ ...options, drawTrails: e.target.checked })
                      }
                    />
                    <span className="switch-track" />
                  </span>
                </label>

                <label className="toggle-row">
                  <span className="toggle-label">Orijinal Sesi Koru</span>
                  <span className="switch">
                    <input
                      type="checkbox"
                      checked={options.preserveAudio}
                      onChange={(e) =>
                        setOptions({
                          ...options,
                          preserveAudio: e.target.checked,
                        })
                      }
                    />
                    <span className="switch-track" />
                  </span>
                </label>

                <label className="toggle-row">
                  <span className="toggle-label">Üst Bilgi Şeridi</span>
                  <span className="switch">
                    <input
                      type="checkbox"
                      checked={options.drawHud}
                      onChange={(e) =>
                        setOptions({ ...options, drawHud: e.target.checked })
                      }
                    />
                    <span className="switch-track" />
                  </span>
                </label>
              </div>

              <div className="controls-stack">
                <div className="control-block">
                  <div className="control-header">
                    <span>Algılama Güven Eşiği</span>
                    <span className="control-value">
                      %{Math.round(options.confThreshold * 100)}
                    </span>
                  </div>
                  <input
                    id="conf-slider"
                    type="range"
                    min="0.15"
                    max="0.60"
                    step="0.05"
                    value={options.confThreshold}
                    className="range-slider"
                    onChange={(e) =>
                      setOptions({
                        ...options,
                        confThreshold: parseFloat(e.target.value),
                      })
                    }
                  />
                </div>

                <div className="control-block">
                  <div className="control-header">
                    <span>Maksimum İşleme Süresi</span>
                    <span className="control-value">
                      {options.maxDurationSec === 0
                        ? 'Tüm video'
                        : `İlk ${options.maxDurationSec} sn`}
                    </span>
                  </div>
                  <div
                    className="segmented"
                    role="group"
                    aria-label="Maksimum süre"
                  >
                    {DURATION_CHOICES.map((choice) => (
                      <button
                        key={choice.value}
                        type="button"
                        className={`segment-btn${
                          options.maxDurationSec === choice.value
                            ? ' is-active'
                            : ''
                        }`}
                        onClick={() =>
                          setOptions({
                            ...options,
                            maxDurationSec: choice.value,
                          })
                        }
                      >
                        {choice.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}
        </section>
      )}

      {/* 4. Sonuç Önizleme (Canlı 3D Stadyum + MP4 İndirme) */}
      {phase === 'completed' &&
        job &&
        job.result &&
        resolvedVideoUrl &&
        resolvedDownloadUrl && (
          <section
            className="panel"
            id="result-panel"
            aria-labelledby="result-section-title"
          >
            <div className="panel-header">
              <h2 className="panel-title" id="result-section-title">
                Analiz Tamamlandı
              </h2>
              <span className="panel-hint">
                {job.result.width}×{job.result.height} • {job.result.fps} FPS
              </span>
            </div>

            {trackingData && (
              <div className="segmented-two result-tabs" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={resultTab === '3d'}
                  className={`segment-btn${resultTab === '3d' ? ' is-active' : ''}`}
                  onClick={() => setResultTab('3d')}
                >
                  Canlı 3D Stadyum (60 FPS)
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={resultTab === 'video'}
                  className={`segment-btn${resultTab === 'video' ? ' is-active' : ''}`}
                  onClick={() => setResultTab('video')}
                >
                  İşlenmiş MP4 Video
                </button>
              </div>
            )}

            {resultTab === '3d' && trackingData ? (
              <Stadium3DViewer
                tracking={trackingData}
                trackingDownloadUrl={
                  job.tracking_url
                    ? resolveApiUrl(job.tracking_url, apiBaseUrl)
                    : null
                }
              />
            ) : (
              <div className="video-stage">
                <video
                  id="result-video-player"
                  className="video-player"
                  src={resolvedVideoUrl}
                  controls
                  playsInline
                  preload="metadata"
                />
              </div>
            )}

            <div className="action-row">
              <a
                id="download-video-btn"
                href={resolvedDownloadUrl}
                download
                className="btn-primary"
              >
                İşlenmiş Videoyu İndir (MP4)
              </a>
              <button
                type="button"
                id="new-analysis-btn"
                className="btn-secondary"
                onClick={handleReset}
              >
                Yeni Video Analiz Et
              </button>
            </div>
            <p className="ios-tip">
              iPhone Safari’de indirilen video Dosyalar &gt; İndirilenler
              klasörüne kaydedilir.
            </p>

            <div className="summary-grid">
              <div className="metric-cell">
                <div className="metric-label">Takip Edilen</div>
                <div className="metric-value">
                  {job.result.unique_players_tracked} oyuncu
                </div>
              </div>
              <div className="metric-cell">
                <div className="metric-label">Aynı Anda Maks.</div>
                <div className="metric-value">
                  {job.result.max_simultaneous_players} oyuncu
                </div>
              </div>
              <div className="metric-cell">
                <div className="metric-label">İşlem Süresi</div>
                <div className="metric-value">
                  {job.result.processing_time_sec} sn
                </div>
              </div>
              <div className="metric-cell">
                <div className="metric-label">Video Sesi</div>
                <div className="metric-value">
                  {job.result.audio_preserved ? 'Korundu' : 'Sessiz'}
                </div>
              </div>
            </div>

            {job.result.top_players.length > 0 && (
              <div className="players-list">
                <div className="panel-hint">Öne Çıkan Takip Edilen Oyuncular</div>
                {job.result.top_players.slice(0, 6).map((p) => (
                  <div className="player-row" key={p.track_id}>
                    <span className="player-id-wrap">
                      <span
                        className="color-dot"
                        style={{ backgroundColor: p.color_hex }}
                      />
                      Oyuncu #{p.track_id}
                    </span>
                    <span className="player-stats">
                      {p.frames_visible} kare • {p.distance_px} px
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}
        </>
      )}
    </main>
  )
}
