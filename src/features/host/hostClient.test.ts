import { afterEach, describe, expect, it, vi } from 'vitest'
import { HOST_MODELS, listHostModels, pullHostModel } from './hostClient'

afterEach(() => vi.unstubAllGlobals())

describe('Host model requests', () => {
  it('offers the Qwen 3 instruct variant rather than the thinking-only alias', () => {
    expect(HOST_MODELS.map((model) => model.id)).toContain('qwen3:4b-instruct')
    expect(HOST_MODELS.map((model) => model.id)).not.toContain('qwen3:4b')
  })

  it('blocks all model management before network access when privacy mode is on', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await expect(listHostModels(true)).rejects.toThrow('Privacy mode')
    await expect(pullHostModel('qwen3:4b-instruct', true, () => {})).rejects.toThrow('Privacy mode')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('lists installed models and reads streamed download progress', async () => {
    const body = new ReadableStream({ start(controller) {
      controller.enqueue(new TextEncoder().encode('{"status":"downloading","completed":5,"total":10}\n{"status":"success"}\n'))
      controller.close()
    } })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ models: [{ name: 'qwen3:4b' }] }))).mockResolvedValueOnce(new Response(body)))
    expect(await listHostModels(false)).toEqual(['qwen3:4b'])
    const progress: string[] = []
    await pullHostModel('qwen3:4b-instruct', false, (value) => progress.push(value))
    expect(progress).toEqual(['downloading (50%)', 'success'])
  })

  it('reports a download that ends without a success event', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"status":"downloading"}\n')))
    await expect(pullHostModel('qwen3:4b-instruct', false, () => {})).rejects.toThrow('before completion')
  })

  it('rejects models outside the curated catalog', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await expect(pullHostModel('other:latest', false, () => {})).rejects.toThrow('catalog')
    expect(fetchMock).not.toHaveBeenCalled()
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
