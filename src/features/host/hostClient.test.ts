import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  HOST_MODELS,
  checkHostStatus,
  deleteHostModel,
  hostBaseUrl,
  listHostModels,
  matchesModelTag,
  normalizeOllamaModelName,
  pullHostModel,
  type HostPullProgress,
} from './hostClient'

afterEach(() => vi.unstubAllGlobals())

describe('normalizeOllamaModelName and matchesModelTag', () => {
  it.each([
    'gemma3:1b',
    'qwen3:4b-instruct',
    'llama3.2:3b',
    'deepseek-r1',
    'library/llama3.2:latest',
    'hf.co/bartowski/Llama-3.2-1B-Instruct-GGUF:Q4_K_M',
    '  qwen2.5-coder:7b  ',
  ])('accepts valid model tag %j', (raw) => {
    expect(normalizeOllamaModelName(raw)).toBe(raw.trim())
  })

  it.each([
    '',
    '   ',
    'a'.repeat(257),
    'llama 3:8b',
    'llama3\n:8b',
    '../etc/passwd',
    'http://evil.invalid/model',
    'https://evil.invalid/model',
    'model?foo=1',
    'model#frag',
    'a/b/c/d:latest',
    ':latest',
    '-leading-dash',
    '.leading-dot',
  ])('rejects invalid model tag %j', (raw) => {
    expect(() => normalizeOllamaModelName(raw)).toThrow()
  })

  it('matches implicit :latest tags properly', () => {
    expect(matchesModelTag('llama3:latest', 'llama3')).toBe(true)
    expect(matchesModelTag('llama3', 'llama3:latest')).toBe(true)
    expect(matchesModelTag('qwen3:4b-instruct', 'qwen3:4b-instruct')).toBe(true)
    expect(matchesModelTag('qwen3:4b-instruct', 'qwen3:4b')).toBe(false)
  })
})

describe('Host model requests', () => {
  it('offers the Qwen 3 instruct variant rather than the thinking-only alias', () => {
    expect(HOST_MODELS.map((model) => model.id)).toContain('qwen3:4b-instruct')
    expect(HOST_MODELS.map((model) => model.id)).not.toContain('qwen3:4b')
  })

  it('allows same-origin Host and direct loopback endpoints in privacy mode while blocking remote URLs', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({ models: [{ name: 'gemma3:1b' }] }))
      .mockResolvedValueOnce(Response.json({ models: [{ name: 'llama3.2:3b' }] }))
      .mockResolvedValueOnce(Response.json({ cloud: { disabled: true } }))
    vi.stubGlobal('fetch', fetchMock)

    expect(await listHostModels(true)).toEqual([{ name: 'gemma3:1b' }])
    expect(await listHostModels(true, 'http://localhost:11434')).toEqual([{ name: 'llama3.2:3b' }])
    expect(await checkHostStatus(true)).toEqual({ verified: true, cloudDisabled: true })

    expect(fetchMock).toHaveBeenNthCalledWith(1, `${hostBaseUrl()}/api/tags`, expect.objectContaining({ method: 'GET', redirect: 'error' }))
    expect(fetchMock).toHaveBeenNthCalledWith(2, 'http://localhost:11434/api/tags', expect.objectContaining({ method: 'GET', redirect: 'error' }))
    expect(fetchMock).toHaveBeenNthCalledWith(3, `${hostBaseUrl()}/api/status`, expect.objectContaining({ method: 'GET', redirect: 'error' }))

    const blockedFetch = vi.fn()
    vi.stubGlobal('fetch', blockedFetch)
    await expect(listHostModels(true, 'https://remote.invalid')).rejects.toThrow('Privacy mode')
    await expect(pullHostModel('llama3.2:3b', true, () => {}, 'https://remote.invalid')).rejects.toThrow('Privacy mode')
    await expect(deleteHostModel('llama3.2:3b', true, 'https://remote.invalid')).rejects.toThrow('Privacy mode')
    await expect(checkHostStatus(true, 'https://remote.invalid')).rejects.toThrow('Privacy mode')
    await expect(listHostModels(true, `${window.location.origin}/omnibox-host/extra`)).rejects.toThrow('Privacy mode')
    expect(blockedFetch).not.toHaveBeenCalled()
  })

  it('parses rich installed model metadata from /api/tags', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(
        Response.json({
          models: [
            {
              name: 'qwen3:4b-instruct',
              size: 2684354560,
              modified_at: '2026-04-01T10:00:00Z',
              details: {
                parameter_size: '4.0B',
                quantization_level: 'Q4_K_M',
                family: 'qwen3',
              },
            },
          ],
        }),
      ),
    )

    expect(await listHostModels(false)).toEqual([
      {
        name: 'qwen3:4b-instruct',
        size: 2684354560,
        modifiedAt: '2026-04-01T10:00:00Z',
        parameterSize: '4.0B',
        quantizationLevel: 'Q4_K_M',
        family: 'qwen3',
      },
    ])
  })

  it('pulls any valid arbitrary Ollama tag and emits structured progress', async () => {
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"status":"downloading","completed":500,"total":1000}\n{"status":"success"}\n'))
        controller.close()
      },
    })
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response(body))
    vi.stubGlobal('fetch', fetchMock)

    const progress: HostPullProgress[] = []
    await pullHostModel('llama3.2:3b', true, (value) => progress.push(value))

    expect(fetchMock).toHaveBeenCalledWith(
      `${hostBaseUrl()}/api/pull`,
      expect.objectContaining({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'llama3.2:3b', stream: true }),
        redirect: 'error',
      }),
    )
    expect(progress).toEqual([
      { status: 'downloading', completed: 500, total: 1000, percent: 50, label: 'downloading (50%)' },
      { status: 'success', completed: undefined, total: undefined, percent: undefined, label: 'success' },
    ])
  })

  it('reports a download that ends without a success event', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"status":"downloading"}\n')))
    await expect(pullHostModel('qwen3:4b-instruct', false, () => {})).rejects.toThrow('before completion')
  })

  it('rejects invalid model names before fetch', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await expect(pullHostModel('../bad-model', false, () => {})).rejects.toThrow('Invalid')
    await expect(deleteHostModel('bad model', false)).rejects.toThrow('spaces')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('deletes an installed model cleanly on empty 200 OK and extracts JSON errors on failure', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
      .mockResolvedValueOnce(Response.json({ error: 'model not found' }, { status: 404 }))
      .mockResolvedValueOnce(new Response('<!doctype html><html></html>', { status: 200, headers: { 'Content-Type': 'text/html' } }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(deleteHostModel('llama3.2:3b', true)).resolves.toBeUndefined()
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      `${hostBaseUrl()}/api/delete`,
      expect.objectContaining({
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'llama3.2:3b' }),
        redirect: 'error',
      }),
    )

    await expect(deleteHostModel('missing:latest', true)).rejects.toThrow('model not found')
    await expect(deleteHostModel('llama3.2:3b', true)).rejects.toThrow('OmniBox AI Host is unavailable on this origin.')
  })

  it('reports a clean error on HTML 200 SPA fallback responses', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn()
        .mockResolvedValueOnce(new Response('<!doctype html><html><body>SPA</body></html>', { status: 200, headers: { 'Content-Type': 'text/html' } }))
        .mockResolvedValueOnce(new Response('<!doctype html><html><body>SPA</body></html>', { status: 200, headers: { 'Content-Type': 'text/html' } })),
    )
    await expect(listHostModels(false)).rejects.toThrow('OmniBox AI Host is unavailable on this origin.')
    await expect(pullHostModel('qwen3:4b-instruct', false, () => {})).rejects.toThrow('OmniBox AI Host is unavailable on this origin.')
  })

  it('rejects malformed JSON and unexpected payload shapes cleanly', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn()
        .mockResolvedValueOnce(new Response('{invalid json', { status: 200 }))
        .mockResolvedValueOnce(new Response(JSON.stringify({ models: [{ id: 123 }] }), { status: 200 }))
        .mockResolvedValueOnce(new Response(JSON.stringify(['not-an-object']), { status: 200 }))
        .mockResolvedValueOnce(new Response('{invalid json\n', { status: 200 }))
        .mockResolvedValueOnce(new Response('["not-an-object"]\n', { status: 200 })),
    )
    await expect(listHostModels(false)).rejects.toThrow('OmniBox AI Host is unavailable on this origin.')
    await expect(listHostModels(false)).rejects.toThrow('OmniBox AI Host is unavailable on this origin.')
    await expect(listHostModels(false)).rejects.toThrow('OmniBox AI Host is unavailable on this origin.')
    await expect(pullHostModel('qwen3:4b-instruct', false, () => {})).rejects.toThrow('OmniBox AI Host is unavailable on this origin.')
    await expect(pullHostModel('qwen3:4b-instruct', false, () => {})).rejects.toThrow('OmniBox AI Host is unavailable on this origin.')
  })
})
