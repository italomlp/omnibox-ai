export const HOST_MODELS = [
  { id: 'gemma3:1b', label: 'Gemma 3 1B', equivalent: 'WebLLM Gemma 3 1B' },
  { id: 'qwen3:4b-instruct', label: 'Qwen 3 4B Instruct', equivalent: 'WebLLM Qwen 3 4B' },
] as const

export const HOST_PATH = '/omnibox-host'
export const hostBaseUrl = () => `${window.location.origin}${HOST_PATH}`

function requireAccess(privacyMode: boolean) {
  if (privacyMode) throw new Error('Privacy mode blocks Host model management.')
}

export async function listHostModels(privacyMode: boolean, signal?: AbortSignal): Promise<string[]> {
  requireAccess(privacyMode)
  const response = await fetch(`${hostBaseUrl()}/api/tags`, { signal, redirect: 'error' })
  if (!response.ok) throw new Error(`Host unavailable (${response.status}).`)
  const data: { models?: { name: string }[] } = await response.json()
  return (data.models ?? []).map((model) => model.name)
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
  const process = (line: string) => {
    if (!line.trim()) return
    const item: { error?: string; status?: string; completed?: number; total?: number } = JSON.parse(line)
    if (item.error) throw new Error(item.error)
    if (item.status === 'success') succeeded = true
    const percent = item.total && item.completed !== undefined ? ` (${Math.round(item.completed / item.total * 100)}%)` : ''
    onProgress(`${item.status ?? 'Downloading'}${percent}`)
  }
  try {
    while (true) {
      const { done, value } = await reader.read()
      buffer += decoder.decode(value, { stream: !done })
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      lines.forEach(process)
      if (done) break
    }
    process(buffer)
    if (!succeeded) throw new Error('Model download ended before completion.')
  } finally {
    await reader.cancel().catch(() => {})
  }
}
