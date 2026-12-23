import {
  HOST_PATH,
  checkOllamaCloudStatus,
  isSameOriginHostBaseUrl,
  resolvePrivateOllamaBaseUrl,
  type OllamaCloudStatusResult,
} from '../../services/streaming/ollamaPrivacy'

export { HOST_PATH, type OllamaCloudStatusResult }

export const HOST_MODELS = [
  { id: 'gemma3:1b', label: 'Gemma 3 1B', equivalent: 'WebLLM Gemma 3 1B' },
  { id: 'qwen3:4b-instruct', label: 'Qwen 3 4B Instruct', equivalent: 'WebLLM Qwen 3 4B' },
] as const

export const hostBaseUrl = () => `${window.location.origin}${HOST_PATH}`

export interface HostInstalledModel {
  name: string
  size?: number
  modifiedAt?: string
  parameterSize?: string
  quantizationLevel?: string
  family?: string
}

export interface HostPullProgress {
  status: string
  completed?: number
  total?: number
  percent?: number
  label: string
}

const HOST_UNAVAILABLE_ERROR = 'OmniBox AI Host is unavailable on this origin.'
const OLLAMA_MODEL_TAG_PATTERN =
  /^[a-zA-Z0-9][a-zA-Z0-9._-]*(?:\/[a-zA-Z0-9][a-zA-Z0-9._-]*){0,2}(?::[a-zA-Z0-9][a-zA-Z0-9._-]*)?$/

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function createAbortError(): Error {
  const error = new Error('Host request aborted.')
  error.name = 'AbortError'
  return error
}

function isHtmlResponse(response: Response): boolean {
  const contentType = response.headers.get('content-type') ?? ''
  return contentType.toLowerCase().includes('text/html')
}

function cancelResponseBody(response: Response): void {
  void response.body?.cancel().catch(() => {})
}

function resolveTargetBaseUrl(privacyMode: boolean, baseUrl?: string): string {
  const candidate = baseUrl?.trim() ? baseUrl.trim() : hostBaseUrl()

  if (privacyMode) {
    return resolvePrivateOllamaBaseUrl(candidate)
  }

  try {
    const parsed = new URL(candidate)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('Ollama base URL must use http:// or https://.')
    }
    return candidate.replace(/\/+$/, '')
  } catch (error) {
    if (error instanceof Error && error.message.includes('http://')) {
      throw error
    }
    throw new Error('Invalid Ollama base URL.')
  }
}

function unavailableErrorFor(baseUrl: string): Error {
  return new Error(
    isSameOriginHostBaseUrl(baseUrl)
      ? HOST_UNAVAILABLE_ERROR
      : 'Ollama endpoint returned an unexpected response.',
  )
}

function canonicalModelTag(tag: string): string {
  const trimmed = tag.trim()
  const lastSlash = trimmed.lastIndexOf('/')
  const hasExplicitTag = trimmed.indexOf(':', lastSlash + 1) !== -1
  return hasExplicitTag ? trimmed : `${trimmed}:latest`
}

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}

/**
 * Validates and normalizes an Ollama model tag (e.g. `llama3.2:3b`,
 * `qwen2.5-coder:7b`, `hf.co/user/model:Q4_K_M`).
 */
export function normalizeOllamaModelName(raw: string): string {
  const trimmed = raw.trim()

  if (!trimmed) {
    throw new Error('Enter a model name (for example, llama3.2:3b).')
  }
  if (trimmed.length > 256) {
    throw new Error('Model name must be 256 characters or fewer.')
  }
  if (/\s/.test(trimmed) || hasControlChar(trimmed)) {
    throw new Error('Model name cannot contain spaces or control characters.')
  }
  if (
    trimmed.includes('..') ||
    /^https?:\/\//i.test(trimmed) ||
    trimmed.includes('?') ||
    trimmed.includes('#')
  ) {
    throw new Error('Invalid Ollama model name.')
  }
  if (!OLLAMA_MODEL_TAG_PATTERN.test(trimmed)) {
    throw new Error('Invalid Ollama model name. Use letters, numbers, dots, hyphens, underscores, optional namespace, and optional :tag.')
  }

  return trimmed
}

/**
 * Compares an installed Ollama model name against a query tag, accounting for
 * Ollama's implicit `:latest` suffix.
 */
export function matchesModelTag(installedName: string, queryTag: string): boolean {
  const a = installedName.trim()
  const b = queryTag.trim()
  if (!a || !b) return false
  return canonicalModelTag(a) === canonicalModelTag(b)
}

export async function listHostModels(
  privacyMode: boolean,
  baseUrl?: string,
  signal?: AbortSignal,
): Promise<HostInstalledModel[]> {
  const targetBaseUrl = resolveTargetBaseUrl(privacyMode, baseUrl)
  const response = await fetch(`${targetBaseUrl}/api/tags`, {
    method: 'GET',
    cache: 'no-store',
    signal,
    redirect: 'error',
  })

  if (!response.ok) {
    cancelResponseBody(response)
    throw new Error(
      isSameOriginHostBaseUrl(targetBaseUrl)
        ? `Host unavailable (${response.status}).`
        : `Ollama unavailable (${response.status}).`,
    )
  }

  if (isHtmlResponse(response)) {
    cancelResponseBody(response)
    throw unavailableErrorFor(targetBaseUrl)
  }

  let data: unknown
  try {
    data = await response.json()
  } catch {
    throw unavailableErrorFor(targetBaseUrl)
  }

  if (!isRecord(data)) {
    throw unavailableErrorFor(targetBaseUrl)
  }
  if (data.models === undefined) {
    return []
  }
  if (
    !Array.isArray(data.models) ||
    !data.models.every((model) => isRecord(model) && typeof model.name === 'string')
  ) {
    throw unavailableErrorFor(targetBaseUrl)
  }

  return data.models.map((model) => {
    const record = model as Record<string, unknown>
    const details = isRecord(record.details) ? record.details : undefined
    return {
      name: record.name as string,
      size:
        typeof record.size === 'number' && Number.isFinite(record.size)
          ? record.size
          : undefined,
      modifiedAt: typeof record.modified_at === 'string' ? record.modified_at : undefined,
      parameterSize:
        typeof details?.parameter_size === 'string' ? details.parameter_size : undefined,
      quantizationLevel:
        typeof details?.quantization_level === 'string'
          ? details.quantization_level
          : undefined,
      family: typeof details?.family === 'string' ? details.family : undefined,
    }
  })
}

export async function pullHostModel(
  model: string,
  privacyMode: boolean,
  onProgress: (progress: HostPullProgress) => void,
  baseUrl?: string,
  signal?: AbortSignal,
): Promise<void> {
  const targetBaseUrl = resolveTargetBaseUrl(privacyMode, baseUrl)
  const normalizedModel = normalizeOllamaModelName(model)

  const response = await fetch(`${targetBaseUrl}/api/pull`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: normalizedModel, stream: true }),
    signal,
    redirect: 'error',
  })

  if (isHtmlResponse(response)) {
    cancelResponseBody(response)
    throw unavailableErrorFor(targetBaseUrl)
  }

  if (!response.ok) {
    let errorMessage = `Model download failed (${response.status}).`
    try {
      const payload = await response.json()
      if (isRecord(payload) && typeof payload.error === 'string' && payload.error.trim()) {
        errorMessage = payload.error.trim()
      }
    } catch {
      cancelResponseBody(response)
    }
    throw new Error(errorMessage)
  }

  if (!response.body) {
    throw unavailableErrorFor(targetBaseUrl)
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let succeeded = false

  const onAbort = () => {
    void reader.cancel().catch(() => {})
  }
  signal?.addEventListener('abort', onAbort, { once: true })

  const processLine = (line: string) => {
    if (!line.trim()) return
    let parsed: unknown
    try {
      parsed = JSON.parse(line)
    } catch {
      throw unavailableErrorFor(targetBaseUrl)
    }
    if (!isRecord(parsed)) {
      throw unavailableErrorFor(targetBaseUrl)
    }
    if (typeof parsed.error === 'string' && parsed.error) {
      throw new Error(parsed.error)
    }

    const status = typeof parsed.status === 'string' && parsed.status ? parsed.status : 'Downloading'
    const completed =
      typeof parsed.completed === 'number' && Number.isFinite(parsed.completed)
        ? parsed.completed
        : undefined
    const total =
      typeof parsed.total === 'number' && Number.isFinite(parsed.total) && parsed.total > 0
        ? parsed.total
        : undefined
    const percent =
      total !== undefined && completed !== undefined
        ? Math.min(100, Math.max(0, Math.round((completed / total) * 100)))
        : undefined

    if (status === 'success') {
      succeeded = true
    }

    const label = percent !== undefined ? `${status} (${percent}%)` : status
    onProgress({ status, completed, total, percent, label })
  }

  try {
    while (true) {
      if (signal?.aborted) throw createAbortError()
      const { done, value } = await reader.read()
      if (signal?.aborted) throw createAbortError()
      buffer += decoder.decode(value, { stream: !done })
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      lines.forEach(processLine)
      if (done) break
    }
    processLine(buffer)
    if (!succeeded) {
      throw new Error('Model download ended before completion.')
    }
  } finally {
    signal?.removeEventListener('abort', onAbort)
    await reader.cancel().catch(() => {})
  }
}

export async function deleteHostModel(
  model: string,
  privacyMode: boolean,
  baseUrl?: string,
  signal?: AbortSignal,
): Promise<void> {
  const targetBaseUrl = resolveTargetBaseUrl(privacyMode, baseUrl)
  const normalizedModel = normalizeOllamaModelName(model)

  const response = await fetch(`${targetBaseUrl}/api/delete`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: normalizedModel }),
    signal,
    redirect: 'error',
  })

  if (isHtmlResponse(response)) {
    cancelResponseBody(response)
    throw unavailableErrorFor(targetBaseUrl)
  }

  if (!response.ok) {
    let errorMessage = `Model delete failed (${response.status}).`
    try {
      const text = await response.text()
      if (text.trim()) {
        const parsed = JSON.parse(text)
        if (isRecord(parsed) && typeof parsed.error === 'string' && parsed.error.trim()) {
          errorMessage = parsed.error.trim()
        }
      }
    } catch {
      cancelResponseBody(response)
    }
    throw new Error(errorMessage)
  }

  // Ollama returns 200 OK with an empty body on successful delete.
  const bodyText = await response.text().catch(() => '')
  if (!bodyText.trim()) return

  try {
    const parsed = JSON.parse(bodyText)
    if (isRecord(parsed) && typeof parsed.error === 'string' && parsed.error.trim()) {
      throw new Error(parsed.error.trim())
    }
  } catch (error) {
    if (error instanceof Error && !(error instanceof SyntaxError)) {
      throw error
    }
  }
}

export async function checkHostStatus(
  privacyMode: boolean,
  baseUrl?: string,
  signal?: AbortSignal,
): Promise<OllamaCloudStatusResult> {
  const targetBaseUrl = resolveTargetBaseUrl(privacyMode, baseUrl)
  return checkOllamaCloudStatus(targetBaseUrl, signal)
}
