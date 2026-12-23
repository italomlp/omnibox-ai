import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useSettingsStore } from '../../store/useSettingsStore'
import { HostModels } from './HostModels'
import { HOST_MODELS, hostBaseUrl } from './hostClient'

beforeEach(() => {
  useSettingsStore.persist.setOptions({
    storage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  })
  useSettingsStore.setState({
    ollamaInstalledModels: [],
    dismissedHostSuggestions: [],
    customHostModels: [],
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('HostModels', () => {
  it('makes zero automatic requests on render and stays enabled in privacy mode', () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch')
    render(<HostModels privacyMode onSelect={() => {}} />)

    expect(screen.getByText(/Privacy Hard-Drop Mode keeps inference strictly local/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /refresh installed models/i })).toBeEnabled()
    expect(screen.getByRole('button', { name: /pull model/i })).toBeEnabled()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('refreshes installed models, displays OLLAMA_NO_CLOUD badge, syncs store, and selects a model in privacy mode', async () => {
    const onSelect = vi.fn()
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(
        Response.json({
          models: [
            {
              name: 'gemma3:1b',
              size: 855_000_000,
              details: { parameter_size: '1B', quantization_level: 'Q4_K_M' },
            },
            {
              name: 'llama3.2:3b',
              size: 2_147_483_648,
              details: { parameter_size: '3.2B', quantization_level: 'Q4_K_M' },
            },
          ],
        }),
      )
      .mockResolvedValueOnce(Response.json({ cloud: { disabled: true } }))
    vi.stubGlobal('fetch', fetchMock)

    render(
      <HostModels
        privacyMode
        activeBaseUrl={hostBaseUrl()}
        activeModel="gemma3:1b"
        onSelect={onSelect}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: /refresh installed models/i }))

    expect(await screen.findByText(/Local-only verified \(OLLAMA_NO_CLOUD=1\)/i)).toBeInTheDocument()
    expect(screen.getByText('llama3.2:3b')).toBeInTheDocument()
    expect(screen.getByText(/2\.0 GB · 3\.2B · Q4_K_M/i)).toBeInTheDocument()
    expect(screen.getByText('Active')).toBeInTheDocument()
    expect(useSettingsStore.getState().ollamaInstalledModels).toEqual(['gemma3:1b', 'llama3.2:3b'])

    const selectButtons = screen.getAllByRole('button', { name: /^Select$/ })
    fireEvent.click(selectButtons[1])
    expect(onSelect).toHaveBeenCalledWith(hostBaseUrl(), 'llama3.2:3b')
    expect(screen.getByRole('status')).toHaveTextContent('llama3.2:3b selected for Ollama.')
  })

  it('shows warning badge when /api/status reports cloud routing enabled', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({ models: [] }))
      .mockResolvedValueOnce(Response.json({ cloud: { disabled: false } }))
    vi.stubGlobal('fetch', fetchMock)

    render(<HostModels privacyMode onSelect={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: /refresh installed models/i }))

    expect(await screen.findByText(/Cloud routing enabled/i)).toBeInTheDocument()
  })

  it('supports 2-step delete confirmation and auto-selects next remaining model when deleting active model', async () => {
    const onSelect = vi.fn()
    const fetchMock = vi.fn()
      // Initial refresh: tags + status
      .mockResolvedValueOnce(Response.json({ models: [{ name: 'gemma3:1b' }, { name: 'llama3.2:3b' }] }))
      .mockResolvedValueOnce(Response.json({ cloud: { disabled: true } }))
      // DELETE response
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
      // Post-delete refresh: tags + status
      .mockResolvedValueOnce(Response.json({ models: [{ name: 'llama3.2:3b' }] }))
      .mockResolvedValueOnce(Response.json({ cloud: { disabled: true } }))
    vi.stubGlobal('fetch', fetchMock)

    render(
      <HostModels
        privacyMode
        activeBaseUrl={hostBaseUrl()}
        activeModel="gemma3:1b"
        onSelect={onSelect}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: /refresh installed models/i }))
    expect(await screen.findByText('gemma3:1b')).toBeInTheDocument()

    // First click reveals inline confirmation without calling DELETE
    fireEvent.click(screen.getByRole('button', { name: 'Delete gemma3:1b' }))
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(screen.getByRole('button', { name: /confirm delete/i })).toBeInTheDocument()

    // Confirm triggers DELETE and refreshes
    fireEvent.click(screen.getByRole('button', { name: /confirm delete/i }))

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(
        'Deleted gemma3:1b. Switched active model to llama3.2:3b.',
      )
    })
    expect(onSelect).toHaveBeenCalledWith(hostBaseUrl(), 'llama3.2:3b')
    expect(useSettingsStore.getState().ollamaInstalledModels).toEqual(['llama3.2:3b'])
  })

  it('validates custom model input, streams pull progress with Cancel, and refreshes installed list on completion', async () => {
    let streamController: ReadableStreamDefaultController<Uint8Array> | null = null
    const encoder = new TextEncoder()
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        streamController = controller
        controller.enqueue(encoder.encode('{"status":"downloading","completed":52428800,"total":104857600}\n'))
      },
    })

    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(stream, { status: 200 }))
      .mockResolvedValueOnce(Response.json({ models: [{ name: 'qwen2.5-coder:7b' }] }))
      .mockResolvedValueOnce(Response.json({ cloud: { disabled: true } }))
    vi.stubGlobal('fetch', fetchMock)

    render(<HostModels privacyMode onSelect={() => {}} />)

    const input = screen.getByLabelText(/ollama model tag to pull/i)
    fireEvent.change(input, { target: { value: 'invalid model name' } })
    fireEvent.click(screen.getByRole('button', { name: /pull model/i }))

    expect(screen.getByRole('alert')).toHaveTextContent(/cannot contain spaces/i)
    expect(fetchMock).not.toHaveBeenCalled()

    fireEvent.change(input, { target: { value: 'qwen2.5-coder:7b' } })
    fireEvent.click(screen.getByRole('button', { name: /pull model/i }))

    expect(await screen.findByRole('status')).toHaveTextContent('downloading (50%)')
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '50')
    expect(screen.getByText('50 MB / 100 MB')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Cancel$/ })).toBeInTheDocument()

    streamController!.enqueue(encoder.encode('{"status":"success"}\n'))
    streamController!.close()

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent('Download complete: qwen2.5-coder:7b.')
    })
    expect(useSettingsStore.getState().ollamaInstalledModels).toEqual(['qwen2.5-coder:7b'])
    expect(useSettingsStore.getState().customHostModels).toContain('qwen2.5-coder:7b')
  })

  it('aborts an in-flight download on Cancel and shows Download canceled.', async () => {
    let capturedSignal: AbortSignal | undefined
    const encoder = new TextEncoder()
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('{"status":"downloading","completed":1,"total":4}\n'))
      },
    })

    const fetchMock = vi.fn().mockImplementation((_url: string, init?: RequestInit) => {
      capturedSignal = init?.signal ?? undefined
      return Promise.resolve(new Response(stream, { status: 200 }))
    })
    vi.stubGlobal('fetch', fetchMock)

    render(<HostModels privacyMode onSelect={() => {}} />)
    fireEvent.click(screen.getAllByRole('button', { name: /^Download$/ })[0])

    expect(await screen.findByRole('status')).toHaveTextContent('downloading (25%)')
    expect(capturedSignal?.aborted).toBe(false)

    fireEvent.click(screen.getByRole('button', { name: /^Cancel$/ }))

    expect(capturedSignal?.aborted).toBe(true)
    expect(screen.getByRole('status')).toHaveTextContent('Download canceled.')
    expect(screen.queryByRole('button', { name: /^Cancel$/ })).not.toBeInTheDocument()
  })

  it('hides and restores suggested models', () => {
    render(<HostModels privacyMode onSelect={() => {}} />)

    expect(screen.getByText(HOST_MODELS[0].label)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: `Hide ${HOST_MODELS[0].label}` }))

    expect(screen.queryByText(HOST_MODELS[0].label)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /restore defaults/i })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /restore defaults/i }))
    expect(screen.getByText(HOST_MODELS[0].label)).toBeInTheDocument()
  })

  it('displays an error message when refreshing or downloading fails', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('Server error', { status: 502 }))
      .mockResolvedValueOnce(new Response('Server error', { status: 502 }))
      .mockResolvedValueOnce(
        new Response('<!doctype html><html></html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        }),
      )
    vi.stubGlobal('fetch', fetchMock)

    render(<HostModels privacyMode={false} onSelect={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: /refresh installed models/i }))
    expect(await screen.findByRole('status')).toHaveTextContent('Host unavailable (502).')

    fireEvent.click(screen.getAllByRole('button', { name: /^Download$/ })[0])
    expect(await screen.findByRole('status')).toHaveTextContent(
      'OmniBox AI Host is unavailable on this origin.',
    )
  })

  it('aborts an in-flight request to a custom remote URL and blocks follow-up fetches when privacy mode turns on', async () => {
    let capturedSignal: AbortSignal | undefined
    const encoder = new TextEncoder()
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('{"status":"downloading","completed":2,"total":10}\n'))
      },
    })

    const fetchMock = vi.fn().mockImplementation((_url: string, init?: RequestInit) => {
      capturedSignal = init?.signal ?? undefined
      return Promise.resolve(new Response(stream, { status: 200 }))
    })
    vi.stubGlobal('fetch', fetchMock)

    const remoteUrl = 'http://192.168.1.50:11434'
    const { rerender } = render(
      <HostModels privacyMode={false} activeBaseUrl={remoteUrl} onSelect={() => {}} />,
    )

    fireEvent.click(screen.getByRole('button', { name: /active url/i }))
    fireEvent.click(screen.getAllByRole('button', { name: /^Download$/ })[0])

    expect(await screen.findByRole('status')).toHaveTextContent('downloading (20%)')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledWith(
      `${remoteUrl}/api/pull`,
      expect.objectContaining({ method: 'POST' }),
    )
    expect(capturedSignal?.aborted).toBe(false)

    rerender(<HostModels privacyMode activeBaseUrl={remoteUrl} onSelect={() => {}} />)

    await waitFor(() => {
      expect(capturedSignal?.aborted).toBe(true)
    })
    expect(screen.queryByRole('button', { name: /^Cancel$/ })).not.toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('removes deleted custom models from customHostModels and does not treat empty activeBaseUrl as Host', async () => {
    useSettingsStore.setState({ customHostModels: ['qwen2.5-coder:latest'] })
    const onSelect = vi.fn()
    const fetchMock = vi.fn()
      // Initial refresh on Host
      .mockResolvedValueOnce(Response.json({ models: [{ name: 'qwen2.5-coder:latest' }] }))
      .mockResolvedValueOnce(Response.json({ cloud: { disabled: true } }))
      // Delete response
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
      // Post-delete refresh
      .mockResolvedValueOnce(Response.json({ models: [] }))
      .mockResolvedValueOnce(Response.json({ cloud: { disabled: true } }))
    vi.stubGlobal('fetch', fetchMock)

    render(
      <HostModels
        privacyMode
        activeBaseUrl=""
        activeModel="qwen2.5-coder"
        onSelect={onSelect}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: /refresh installed models/i }))
    expect(await screen.findByText('qwen2.5-coder:latest')).toBeInTheDocument()
    // Empty activeBaseUrl means http://localhost:11434, NOT /omnibox-host
    expect(screen.queryByText('Active')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Delete qwen2.5-coder:latest' }))
    fireEvent.click(screen.getByRole('button', { name: /confirm delete/i }))

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent('Deleted qwen2.5-coder:latest.')
    })
    expect(useSettingsStore.getState().customHostModels).toEqual([])
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('aborts sibling status request when /api/tags fails so timers do not leak', async () => {
    let statusSignal: AbortSignal | undefined
    const fetchMock = vi.fn()
      .mockImplementationOnce(() => Promise.resolve(new Response('Bad gateway', { status: 502 })))
      .mockImplementationOnce((_url: string, init?: RequestInit) => {
        statusSignal = init?.signal ?? undefined
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener(
            'abort',
            () => reject(new DOMException('Aborted', 'AbortError')),
            { once: true },
          )
        })
      })
    vi.stubGlobal('fetch', fetchMock)

    render(<HostModels privacyMode onSelect={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: /refresh installed models/i }))

    expect(await screen.findByRole('status')).toHaveTextContent('Host unavailable (502).')
    expect(statusSignal?.aborted).toBe(true)
  })
})
