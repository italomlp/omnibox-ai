import { afterEach, describe, expect, it, vi } from 'vitest'
import { streamLLM, OllamaCORSException } from './index'
import type { StreamCallbacks } from './types'

const credentials = { apiKey: '', baseUrl: 'https://provider.invalid', selectedModel: 'test-model' }
const request = { prompt: 'Synthetic stream fixture' }
const callbacks = () => ({ onChunk: vi.fn(), onComplete: vi.fn(), onError: vi.fn() })
const event = (text: string) => `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`

const responseFromBytes = (bytes: Uint8Array) => new Response(new ReadableStream<Uint8Array>({
  start(controller) {
    // Split every UTF-8 byte, including multibyte characters and incomplete SSE lines.
    for (const byte of bytes) controller.enqueue(new Uint8Array([byte]))
    controller.close()
  },
}), { headers: { 'Content-Type': 'text/event-stream' } })

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('streamLLM execution boundary', () => {
  it('blocks remote Ollama before fetch in privacy mode', async () => {
    const fetcher = vi.fn()
    vi.stubGlobal('fetch', fetcher)
    await expect(streamLLM('ollama', credentials, request, callbacks(), { privacyMode: true })).rejects.toThrow('Privacy mode requires a localhost Ollama address')
    expect(fetcher).not.toHaveBeenCalled()
  })

  it.each(['http://localhost:11434', 'http://127.0.0.1:11434/', 'http://[::1]:11434', ''])('checks cloud status before submitting to %j with redirects disabled', async (baseUrl) => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(Response.json({ cloud: { disabled: true, source: 'env' } }))
      .mockResolvedValueOnce(responseFromBytes(new TextEncoder().encode(event('ok') + 'data: [DONE]\n\n')))
    vi.stubGlobal('fetch', fetcher)
    const observer = callbacks()
    const { signal } = new AbortController()
    const origin = new URL(baseUrl || 'http://localhost:11434').origin
    await streamLLM('ollama', { ...credentials, baseUrl }, request, observer, { privacyMode: true }, signal)
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(fetcher).toHaveBeenNthCalledWith(1, `${origin}/api/status`, { method: 'GET', cache: 'no-store', redirect: 'error', credentials: 'omit', signal: expect.any(AbortSignal) })
    expect(fetcher).toHaveBeenNthCalledWith(2, `${origin}/v1/chat/completions`, expect.objectContaining({ method: 'POST', redirect: 'error', signal }))
    expect(observer.onComplete).toHaveBeenCalledExactlyOnceWith('ok')
  })

  it.each([
    `${window.location.origin}/omnibox-host`,
    `${window.location.origin}/omnibox-host/`,
  ])('allows same-origin OmniBox Host (%s) in privacy mode when /api/status confirms cloud disabled', async (hostUrl) => {
    const expectedBase = `${window.location.origin}/omnibox-host`
    const fetcher = vi.fn()
      .mockResolvedValueOnce(Response.json({ cloud: { disabled: true, source: 'env' } }))
      .mockResolvedValueOnce(responseFromBytes(new TextEncoder().encode(event('host ok') + 'data: [DONE]\n\n')))
    vi.stubGlobal('fetch', fetcher)
    const observer = callbacks()
    const { signal } = new AbortController()

    await streamLLM('ollama', { ...credentials, baseUrl: hostUrl }, request, observer, { privacyMode: true }, signal)

    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(fetcher).toHaveBeenNthCalledWith(1, `${expectedBase}/api/status`, {
      method: 'GET',
      cache: 'no-store',
      redirect: 'error',
      credentials: 'same-origin',
      signal: expect.any(AbortSignal),
    })
    expect(fetcher).toHaveBeenNthCalledWith(
      2,
      `${expectedBase}/v1/chat/completions`,
      expect.objectContaining({ method: 'POST', redirect: 'error', signal }),
    )
    expect(observer.onComplete).toHaveBeenCalledExactlyOnceWith('host ok')
  })

  it.each([
    ['cloud enabled', () => Response.json({ cloud: { disabled: false } })],
    ['missing cloud state', () => Response.json({ version: '0.40.17' })],
    ['non-boolean cloud state', () => Response.json({ cloud: { disabled: 'true' } })],
    ['invalid JSON', () => new Response('Ollama is running')],
    ['HTML SPA fallback', () => new Response('<!doctype html><html></html>', { status: 200, headers: { 'Content-Type': 'text/html' } })],
    ['unsupported status endpoint', () => new Response(null, { status: 404 })],
    ['redirect', () => Response.redirect('https://provider.invalid/api/status', 307)],
    ['network or CORS failure', () => Promise.reject(new TypeError('Failed to fetch'))],
  ])('withholds the prompt for %s on localhost and same-origin Host', async (_reason, statusResponse) => {
    const fetcher = vi.fn().mockImplementationOnce(statusResponse)
    vi.stubGlobal('fetch', fetcher)
    await expect(streamLLM('ollama', { ...credentials, baseUrl: 'http://localhost:11434' }, request, callbacks(), { privacyMode: true })).rejects.toThrow(/OLLAMA_NO_CLOUD.*update Ollama.*WebLLM/i)
    expect(fetcher).toHaveBeenCalledExactlyOnceWith('http://localhost:11434/api/status', expect.objectContaining({ method: 'GET' }))

    const hostFetcher = vi.fn().mockImplementationOnce(statusResponse)
    vi.stubGlobal('fetch', hostFetcher)
    const hostUrl = `${window.location.origin}/omnibox-host`
    await expect(streamLLM('ollama', { ...credentials, baseUrl: hostUrl }, request, callbacks(), { privacyMode: true })).rejects.toThrow(/OLLAMA_NO_CLOUD.*update Ollama.*WebLLM/i)
    expect(hostFetcher).toHaveBeenCalledExactlyOnceWith(`${hostUrl}/api/status`, expect.objectContaining({ method: 'GET' }))
  })

  it.each(['/proxy', '?destination=remote', '#proxy', '?', '#'])('rejects a private Ollama address with suffix %j before fetch', async (suffix) => {
    const fetcher = vi.fn()
    vi.stubGlobal('fetch', fetcher)
    await expect(streamLLM('ollama', { ...credentials, baseUrl: `http://localhost:11434${suffix}` }, request, callbacks(), { privacyMode: true })).rejects.toThrow(/localhost Ollama address/)
    expect(fetcher).not.toHaveBeenCalled()
  })

  it.each([
    `${window.location.origin}/omnibox-host/extra`,
    `${window.location.origin}/omnibox-host?foo=bar`,
    `${window.location.origin}/omnibox-host#frag`,
    'http://localhost:8080/omnibox-host',
    'https://other.example.com/omnibox-host',
  ])('rejects cross-origin or tampered Host path %j before fetch in privacy mode', async (badHostUrl) => {
    const fetcher = vi.fn()
    vi.stubGlobal('fetch', fetcher)
    await expect(streamLLM('ollama', { ...credentials, baseUrl: badHostUrl }, request, callbacks(), { privacyMode: true })).rejects.toThrow('Privacy mode')
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('cancels a pending status check without submitting the prompt or reporting an inference error', async () => {
    vi.useFakeTimers()
    const controller = new AbortController()
    const aborted = { name: 'AbortError' }
    const fetcher = vi.fn().mockImplementationOnce((_url, options: RequestInit) => new Promise((_resolve, reject) => {
      options.signal?.addEventListener('abort', () => reject(new DOMException('Cancelled', 'AbortError')), { once: true })
    }))
    vi.stubGlobal('fetch', fetcher)
    const observer = callbacks()
    const result = streamLLM('ollama', { ...credentials, baseUrl: 'http://localhost:11434' }, request, observer, { privacyMode: true }, controller.signal)
    controller.abort()
    await expect(result).rejects.toMatchObject(aborted)
    expect(fetcher).toHaveBeenCalledExactlyOnceWith('http://localhost:11434/api/status', expect.objectContaining({ signal: expect.any(AbortSignal) }))
    expect(observer.onError).not.toHaveBeenCalled()
    expect(observer.onComplete).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('aborts the status request signal after an HTTP error', async () => {
    let statusSignal: AbortSignal | undefined
    const fetcher = vi.fn().mockImplementationOnce((_url, options: RequestInit) => {
      statusSignal = options.signal ?? undefined
      return Promise.resolve(new Response(new ReadableStream({ start() {} }), { status: 404 }))
    })
    vi.stubGlobal('fetch', fetcher)
    await expect(streamLLM('ollama', { ...credentials, baseUrl: 'http://localhost:11434' }, request, callbacks(), { privacyMode: true })).rejects.toThrow(/could not verify/)
    expect(statusSignal?.aborted).toBe(true)
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('times out a stalled status check without submitting the prompt', async () => {
    vi.useFakeTimers()
    const fetcher = vi.fn().mockImplementationOnce((_url, options: RequestInit) => new Promise((_resolve, reject) => {
      options.signal?.addEventListener('abort', () => reject(new DOMException('Cancelled', 'AbortError')), { once: true })
    }))
    vi.stubGlobal('fetch', fetcher)
    const result = streamLLM('ollama', { ...credentials, baseUrl: 'http://localhost:11434' }, request, callbacks(), { privacyMode: true })
    const rejection = expect(result).rejects.toThrow(/could not verify that Ollama cloud is disabled/)
    expect(vi.getTimerCount()).toBe(1)
    await vi.advanceTimersByTimeAsync(10_000)
    await rejection
    expect(fetcher).toHaveBeenCalledExactlyOnceWith('http://localhost:11434/api/status', expect.objectContaining({ method: 'GET' }))
    expect(vi.getTimerCount()).toBe(0)
  })

  it('throws a Host connectivity error instead of OllamaCORSException on same-origin Host network failure', async () => {
    const fetcher = vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch'))
    vi.stubGlobal('fetch', fetcher)
    const hostUrl = `${window.location.origin}/omnibox-host`
    const err = await streamLLM('ollama', { ...credentials, baseUrl: hostUrl }, request, callbacks(), { privacyMode: false }).catch((e) => e)
    expect(err).toBeInstanceOf(Error)
    expect(err).not.toBeInstanceOf(OllamaCORSException)
    expect((err as Error).message).toMatch(/OmniBox Host connection failed/i)
  })

  it('still throws OllamaCORSException on direct Ollama network failure', async () => {
    const fetcher = vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch'))
    vi.stubGlobal('fetch', fetcher)
    await expect(
      streamLLM('ollama', { ...credentials, baseUrl: 'http://localhost:11434' }, request, callbacks(), { privacyMode: false }),
    ).rejects.toBeInstanceOf(OllamaCORSException)
  })

  it('preserves split UTF-8 events and completes with the accumulated output', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(responseFromBytes(new TextEncoder().encode(event('Olá ') + event('world') + 'data: [DONE]\n\n'))))
    const observer = callbacks()
    await streamLLM('openai', credentials, request, observer, { privacyMode: false })
    expect(observer.onChunk.mock.calls.map(([text]) => text)).toEqual(['Olá ', 'world'])
    expect(observer.onComplete).toHaveBeenCalledExactlyOnceWith('Olá world')
    expect(observer.onError).not.toHaveBeenCalled()
  })

  it('reports an empty completion as an error instead of success', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(responseFromBytes(new TextEncoder().encode('data: [DONE]\n\n'))))
    const observer = callbacks()
    await expect(streamLLM('ollama', credentials, request, observer, { privacyMode: false })).rejects.toThrow('empty response')
    expect(observer.onError).toHaveBeenCalledOnce()
    expect(observer.onComplete).not.toHaveBeenCalled()
  })

  it('reports HTTP failure without completing or emitting content', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('Rate limited', { status: 429 })))
    const observer = callbacks()
    await expect(streamLLM('openai', credentials, request, observer, { privacyMode: false })).rejects.toThrow('API error (429): Rate limited')
    expect(observer.onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'API error (429): Rate limited' }))
    expect(observer.onComplete).not.toHaveBeenCalled()
    expect(observer.onChunk).not.toHaveBeenCalled()
  })

  it.each(['openai', 'anthropic', 'gemini', 'openrouter'] as const)('blocks %s before fetch in privacy mode', async (provider) => {
    const fetcher = vi.fn()
    vi.stubGlobal('fetch', fetcher)
    const observer = callbacks()
    await expect(streamLLM(provider, credentials, request, observer, { privacyMode: true })).rejects.toThrow('Privacy mode blocks cloud provider requests.')
    expect(fetcher).not.toHaveBeenCalled()
    expect(observer.onComplete).not.toHaveBeenCalled()
  })

  it('does not fetch an already cancelled request', async () => {
    const fetcher = vi.fn()
    vi.stubGlobal('fetch', fetcher)
    const controller = new AbortController()
    controller.abort()
    const observer = callbacks()
    await expect(streamLLM('openai', credentials, request, observer, { privacyMode: false }, controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
    expect(fetcher).not.toHaveBeenCalled()
    expect(observer.onComplete).not.toHaveBeenCalled()
    expect(observer.onError).not.toHaveBeenCalled()
  })

  it('stops callbacks after cancellation during streamed output', async () => {
    const controller = new AbortController()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(responseFromBytes(new TextEncoder().encode(event('first') + event('second')))))
    const observer: StreamCallbacks = { onChunk: vi.fn(() => controller.abort()), onComplete: vi.fn(), onError: vi.fn() }
    await expect(streamLLM('openai', credentials, request, observer, { privacyMode: false }, controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
    expect(observer.onChunk).toHaveBeenCalledExactlyOnceWith('first')
    expect(observer.onComplete).not.toHaveBeenCalled()
    expect(observer.onError).not.toHaveBeenCalled()
  })
})
