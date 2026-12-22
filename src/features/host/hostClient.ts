export const HOST_MODELS = [
  { id: 'gemma3:1b', label: 'Gemma 3 1B', equivalent: 'WebLLM Gemma 3 1B' },
  { id: 'qwen3:4b-instruct', label: 'Qwen 3 4B Instruct', equivalent: 'WebLLM Qwen 3 4B' },
] as const

export const HOST_PATH = '/omnibox-host'
export const hostBaseUrl = () => `${window.location.origin}${HOST_PATH}`

const HOST_UNAVAILABLE_ERROR = 'OmniBox AI Host is unavailable on this origin.'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function createAbortError(): Error {
  const error = new Error('Host request aborted.')
  error.name = 'AbortError'
  return error
}

function requireAccess(privacyMode: boolean) {
  if (privacyMode) throw new Error('Privacy mode blocks Host model management.')
}

export async function listHostModels(privacyMode: boolean, signal?: AbortSignal): Promise<string[]> {
  requireAccess(privacyMode)
  const response = await fetch(`${hostBaseUrl()}/api/tags`, { signal, redirect: 'error' })
  if (!response.ok) throw new Error(`Host unavailable (${response.status}).`)
  let data: unknown
  try {
    data = await response.json()
  } catch {
    throw new Error(HOST_UNAVAILABLE_ERROR)
  }
  if (!isRecord(data)) {
    throw new Error(HOST_UNAVAILABLE_ERROR)
  }
  if (data.models === undefined) {
    return []
  }
  if (!Array.isArray(data.models) || !data.models.every((model) => isRecord(model) && typeof model.name === 'string')) {
    throw new Error(HOST_UNAVAILABLE_ERROR)
  }
  return data.models.map((model) => model.name as string)
}

export async function pullHostModel(id: string, privacyMode: boolean, onProgress: (status: string) => void, signal?: AbortSignal): Promise<void> {
  requireAccess(privacyMode)
  if (!HOST_MODELS.some((model) => model.id === id)) throw new Error('Model is not in the Host catalog.')
  const response = await fetch(`${hostBaseUrl()}/api/pull`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: id, stream: true }), signal, redirect: 'error',
  })
  if (!response.ok || !response.body) throw new Error(`Model download failed (${response.status}).`)
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let succeeded = false
  const onAbort = () => {
    void reader.cancel().catch(() => {})
  }
  signal?.addEventListener('abort', onAbort, { once: true })
  const process = (line: string) => {
    if (!line.trim()) return
    let parsed: unknown
    try {
      parsed = JSON.parse(line)
    } catch {
      throw new Error(HOST_UNAVAILABLE_ERROR)
    }
    if (!isRecord(parsed)) {
      throw new Error(HOST_UNAVAILABLE_ERROR)
    }
    if (typeof parsed.error === 'string' && parsed.error) throw new Error(parsed.error)
    const status = typeof parsed.status === 'string' ? parsed.status : undefined
    const completed = typeof parsed.completed === 'number' ? parsed.completed : undefined
    const total = typeof parsed.total === 'number' ? parsed.total : undefined
    if (status === 'success') succeeded = true
    const percent = total && completed !== undefined ? ` (${Math.round(completed / total * 100)}%)` : ''
    onProgress(`${status ?? 'Downloading'}${percent}`)
  }
  try {
    while (true) {
      if (signal?.aborted) throw createAbortError()
      const { done, value } = await reader.read()
      if (signal?.aborted) throw createAbortError()
      buffer += decoder.decode(value, { stream: !done })
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      lines.forEach(process)
      if (done) break
    }
    process(buffer)
    if (!succeeded) throw new Error('Model download ended before completion.')
  } finally {
    signal?.removeEventListener('abort', onAbort)
    await reader.cancel().catch(() => {})
  }
}
