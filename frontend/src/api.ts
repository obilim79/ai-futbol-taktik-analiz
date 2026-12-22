import type {
  AnalysisOptions,
  HealthResponse,
  JobStatusResponse,
  UploadProgressInfo,
} from './types'

const STORAGE_KEY = 'futbol_taktik_api_base_url'

export function normalizeApiBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '')
  if (!trimmed) return ''
  return trimmed.replace(/\/api$/i, '')
}

export function getEnvApiBaseUrl(): string {
  const envVal = import.meta.env.VITE_API_BASE_URL as string | undefined
  return normalizeApiBaseUrl(envVal ?? '')
}

export function getApiBaseUrl(): string {
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search)
    const queryApi = params.get('api')
    if (queryApi && /^https?:\/\//i.test(queryApi.trim())) {
      const normalized = normalizeApiBaseUrl(queryApi)
      try {
        window.localStorage.setItem(STORAGE_KEY, normalized)
      } catch {
        // iOS Ozel Dolasimda localStorage yazimi kisitli olabilir
      }
      return normalized
    }

    try {
      const saved = window.localStorage.getItem(STORAGE_KEY)
      if (saved !== null && saved.trim() !== '') {
        return normalizeApiBaseUrl(saved)
      }
    } catch {
      // localStorage erisilemiyorsa ortam degiskenine don
    }
  }

  return getEnvApiBaseUrl()
}

export function setRuntimeApiBaseUrl(rawUrl: string): string {
  const normalized = normalizeApiBaseUrl(rawUrl)
  if (typeof window !== 'undefined') {
    try {
      if (normalized) {
        window.localStorage.setItem(STORAGE_KEY, normalized)
      } else {
        window.localStorage.removeItem(STORAGE_KEY)
      }
    } catch {
      // yoksay
    }
  }
  return normalized
}

export function resolveApiUrl(path: string, overrideBaseUrl?: string): string {
  if (/^https?:\/\//i.test(path)) {
    return path
  }
  const base =
    overrideBaseUrl !== undefined
      ? normalizeApiBaseUrl(overrideBaseUrl)
      : getApiBaseUrl()
  const cleanPath = path.startsWith('/') ? path : `/${path}`
  return base ? `${base}${cleanPath}` : cleanPath
}

export async function checkBackendHealth(
  overrideBaseUrl?: string,
): Promise<HealthResponse> {
  const controller = new AbortController()
  const timeoutId = window.setTimeout(() => controller.abort(), 8000)
  try {
    const response = await fetch(resolveApiUrl('/api/health', overrideBaseUrl), {
      cache: 'no-store',
      signal: controller.signal,
    })
    if (!response.ok) {
      throw new Error(`Sunucu yanıt vermedi (HTTP ${response.status}).`)
    }
    const contentType = response.headers.get('content-type') || ''
    if (!contentType.includes('application/json')) {
      throw new Error('Geçerli bir analiz sunucusu yanıtı alınamadı.')
    }
    return (await response.json()) as HealthResponse
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('Sunucu yanıt süresi doldu. Adresi kontrol edin.')
    }
    throw err
  } finally {
    window.clearTimeout(timeoutId)
  }
}

async function _extractErrorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const body = (await response.json()) as { detail?: string }
    return body.detail || fallback
  } catch {
    return fallback
  }
}

async function _uploadChunkWithRetry(
  url: string,
  chunkBlob: Blob,
  maxRetries = 2,
): Promise<void> {
  let lastError: Error | null = null
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
        },
        body: chunkBlob,
      })
      if (response.ok) return
      const msg = await _extractErrorMessage(
        response,
        `Parça yükleme hatası (HTTP ${response.status}).`,
      )
      // 4xx hatalarinda (413/400/404) tekrar deneme
      if (response.status >= 400 && response.status < 500) {
        throw new Error(msg)
      }
      lastError = new Error(msg)
    } catch (err) {
      lastError =
        err instanceof Error
          ? err
          : new Error('Yükleme sırasında bağlantı kesildi.')
      if (attempt < maxRetries) {
        await new Promise((r) => window.setTimeout(r, 700 * (attempt + 1)))
      }
    }
  }
  throw lastError || new Error('Video parçası yüklenemedi.')
}

export async function uploadVideoForAnalysis(
  file: File,
  options: AnalysisOptions,
  onUploadProgress: (info: UploadProgressInfo) => void,
): Promise<JobStatusResponse> {
  const filename = file.name || 'iphone_video.mov'
  const totalBytes = file.size

  onUploadProgress({ percent: 1, loadedBytes: 0, totalBytes })

  // 1. Parcali yukleme oturumu baslat
  let initRes: Response
  try {
    initRes = await fetch(resolveApiUrl('/api/uploads/init'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        filename,
        content_type: file.type || '',
        total_size: totalBytes,
      }),
    })
  } catch (err) {
    const detail = err instanceof Error ? ` (${err.message})` : ''
    throw new Error(
      `Yükleme başlatılamadı${detail}. Önizleme sayfasını kapatıp yeniden açın veya harici sunucu adresini kontrol edin.`,
    )
  }

  if (!initRes.ok) {
    throw new Error(
      await _extractErrorMessage(
        initRes,
        `Yükleme başlatılamadı (HTTP ${initRes.status}).`,
      ),
    )
  }

  const initData = (await initRes.json()) as {
    upload_id: string
    chunk_size?: number
  }
  const uploadId = initData.upload_id
  const chunkSize = Math.min(
    768_000,
    Math.max(256_000, initData.chunk_size || 768_000),
  )

  // 2. Videoyu 1.5 MB'lik kucuk parcalar halinde gonder
  let offset = 0
  let chunkIndex = 0
  while (offset < totalBytes) {
    const end = Math.min(totalBytes, offset + chunkSize)
    const slice = file.slice(offset, end)
    const chunkUrl = resolveApiUrl(
      `/api/uploads/${encodeURIComponent(uploadId)}/chunk?index=${chunkIndex}`,
    )

    await _uploadChunkWithRetry(chunkUrl, slice, 2)

    offset = end
    chunkIndex += 1
    const pct = Math.min(99, Math.max(1, Math.round((offset / totalBytes) * 100)))
    onUploadProgress({
      percent: pct,
      loadedBytes: offset,
      totalBytes,
    })
  }

  // 3. Yuklemeyi tamamla ve gercek YOLO+ByteTrack analizini baslat
  const completeRes = await fetch(
    resolveApiUrl(`/api/uploads/${encodeURIComponent(uploadId)}/complete`),
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        render_mode: options.renderMode,
        tactical_title: options.tacticalTitle,
        draw_circles: options.drawCircles,
        draw_ids: options.drawIds,
        draw_arrows: options.drawArrows,
        draw_trails: options.drawTrails,
        draw_hud: options.drawHud,
        preserve_audio: options.preserveAudio,
        conf_threshold: options.confThreshold,
        max_duration_sec: options.maxDurationSec,
      }),
    },
  )

  if (!completeRes.ok) {
    throw new Error(
      await _extractErrorMessage(
        completeRes,
        `Analiz başlatılamadı (HTTP ${completeRes.status}).`,
      ),
    )
  }

  onUploadProgress({ percent: 100, loadedBytes: totalBytes, totalBytes })
  return (await completeRes.json()) as JobStatusResponse
}

export async function fetchJobStatus(
  jobId: string,
  waitSec = 2,
): Promise<JobStatusResponse> {
  const qs = waitSec > 0 ? `?wait=${waitSec}` : ''
  const response = await fetch(
    resolveApiUrl(`/api/jobs/${encodeURIComponent(jobId)}${qs}`),
    {
      cache: 'no-store',
    },
  )
  if (!response.ok) {
    throw new Error(`Durum sorgulanamadı (HTTP ${response.status}).`)
  }
  return (await response.json()) as JobStatusResponse
}

export async function cancelAnalysisJob(jobId: string): Promise<void> {
  try {
    await fetch(resolveApiUrl(`/api/jobs/${encodeURIComponent(jobId)}/cancel`), {
      method: 'POST',
    })
  } catch {
    // iptal istegi basarisiz olsa bile yerel ekrani sifirla
  }
}

export async function fetchTrackingData(trackingPath: string): Promise<import('./types').TrackingPayload | null> {
  try {
    const response = await fetch(resolveApiUrl(trackingPath), {
      cache: 'no-store',
    })
    if (!response.ok) return null
    return (await response.json()) as import('./types').TrackingPayload
  } catch {
    return null
  }
}
