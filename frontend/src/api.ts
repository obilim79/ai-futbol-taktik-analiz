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

export function uploadVideoForAnalysis(
  file: File,
  options: AnalysisOptions,
  onUploadProgress: (info: UploadProgressInfo) => void,
): Promise<JobStatusResponse> {
  return new Promise((resolve, reject) => {
    const formData = new FormData()
    formData.append('file', file, file.name || 'iphone_video.mov')
    formData.append('draw_circles', String(options.drawCircles))
    formData.append('draw_ids', String(options.drawIds))
    formData.append('draw_arrows', String(options.drawArrows))
    formData.append('draw_trails', String(options.drawTrails))
    formData.append('draw_hud', String(options.drawHud))
    formData.append('preserve_audio', String(options.preserveAudio))
    formData.append('conf_threshold', String(options.confThreshold))
    formData.append('max_duration_sec', String(options.maxDurationSec))

    const xhr = new XMLHttpRequest()
    xhr.open('POST', resolveApiUrl('/api/analyze'))

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        const pct = Math.min(100, Math.round((event.loaded / event.total) * 100))
        onUploadProgress({
          percent: pct,
          loadedBytes: event.loaded,
          totalBytes: event.total,
        })
      }
    }

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText) as JobStatusResponse)
        } catch {
          reject(new Error('Sunucu yanıtı okunamadı.'))
        }
      } else {
        try {
          const errBody = JSON.parse(xhr.responseText) as { detail?: string }
          reject(new Error(errBody.detail || `Yükleme hatası (${xhr.status})`))
        } catch {
          reject(new Error(`Yükleme başarısız oldu (HTTP ${xhr.status}).`))
        }
      }
    }

    xhr.onerror = () => {
      reject(
        new Error(
          'Analiz sunucusuna bağlanılamadı. Sunucu adresini yukarıdaki bağlantı ayarından kontrol edin.',
        ),
      )
    }

    xhr.send(formData)
  })
}

export async function fetchJobStatus(jobId: string): Promise<JobStatusResponse> {
  const response = await fetch(
    resolveApiUrl(`/api/jobs/${encodeURIComponent(jobId)}`),
    {
      cache: 'no-store',
    },
  )
  if (!response.ok) {
    throw new Error(`Durum sorgulanamadı (HTTP ${response.status}).`)
  }
  return (await response.json()) as JobStatusResponse
}
